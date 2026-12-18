#!/usr/bin/env bash
set -euo pipefail

base_url="${BASE_URL:-http://localhost:3000}"
allowed_origin="${ALLOWED_ORIGIN:-https://tts.example.test}"
blocked_origin="https://evil.example"

status_code() {
  curl -sS -o /dev/null -w '%{http_code}' "$@"
}

wait_for_health() {
  for _ in $(seq 1 45); do
    if body="$(curl -fsS "$base_url/health" 2>/dev/null)" && [ "$body" = '{"status":"ok"}' ]; then
      echo "health: ok"
      return 0
    fi
    sleep 2
  done

  echo "::error::Production container did not become healthy at $base_url/health" >&2
  return 1
}

wait_for_health

protected_status="$(status_code "$base_url/v1/faculties")"
if [ "$protected_status" != "401" ]; then
  echo "::error::Expected 401 from /v1/faculties, got $protected_status" >&2
  exit 1
fi
echo "protected route: 401"

dev_login_status="$(status_code -X POST -H 'content-type: application/json' -d '{}' "$base_url/v1/auth/dev-login")"
if [ "$dev_login_status" != "404" ]; then
  echo "::error::Expected 404 from dev-login in production, got $dev_login_status" >&2
  exit 1
fi
echo "dev login disabled: 404"

openapi_status="$(status_code "$base_url/openapi")"
if [ "$openapi_status" != "404" ]; then
  echo "::error::Expected 404 from /openapi in production, got $openapi_status" >&2
  exit 1
fi
echo "openapi disabled: 404"

preflight_headers="$(mktemp)"
blocked_headers="$(mktemp)"
trap 'rm -f "$preflight_headers" "$blocked_headers"' EXIT

preflight_status="$(curl -sS -o /dev/null -D "$preflight_headers" -w '%{http_code}' -X OPTIONS \
  -H "Origin: $allowed_origin" \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: content-type' \
  "$base_url/v1/auth/me")"

if [ "$preflight_status" != "204" ]; then
  echo "::error::Expected 204 from CORS preflight, got $preflight_status" >&2
  exit 1
fi
if ! tr -d '\r' < "$preflight_headers" | grep -iFxq "access-control-allow-origin: $allowed_origin"; then
  echo "::error::CORS preflight did not allow $allowed_origin" >&2
  exit 1
fi
if ! tr -d '\r' < "$preflight_headers" | grep -iFxq 'access-control-allow-credentials: true'; then
  echo "::error::CORS preflight did not allow credentials" >&2
  exit 1
fi
echo "cors allowed origin: ok"

curl -sS -o /dev/null -D "$blocked_headers" -X OPTIONS \
  -H "Origin: $blocked_origin" \
  -H 'Access-Control-Request-Method: GET' \
  "$base_url/v1/auth/me"

if tr -d '\r' < "$blocked_headers" | grep -iEq '^access-control-allow-origin:'; then
  echo "::error::CORS allowed an unlisted origin ($blocked_origin)" >&2
  exit 1
fi
echo "cors blocked origin: ok"
