/**
 * `Avatar.Fallback` derives one initial per whitespace-separated word and
 * renders all of them. Pre-formatting the value as up to three initials keeps
 * long names from overflowing the small avatars used in admin lists.
 */
export const getAvatarFallbackName = (name: string) => {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return ''

  const initials =
    words.length === 1
      ? words[0]
          .slice(0, 3)
          .split('')
          .map((letter) => letter)
      : words.slice(0, 3).map((word) => word[0])

  return initials.join(' ')
}
