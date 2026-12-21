import { expect } from 'bun:test'

/**
 * Awaits a rejected promise and asserts that it throws an `Error` whose message
 * contains `expectedMessage`. Captures the rejection explicitly instead of
 * `.rejects.toThrow`, which Bun types as returning `void` and trips TS80007.
 */
export async function expectRejects(promise: Promise<unknown>, expectedMessage: string): Promise<void> {
  let error: unknown

  try {
    await promise
  } catch (caught) {
    error = caught
  }

  expect(error).toBeInstanceOf(Error)
  expect((error as Error).message).toContain(expectedMessage)
}
