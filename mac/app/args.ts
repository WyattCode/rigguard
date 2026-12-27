/** Whether a launch argument is an option the packaged app does not accept. */
export function isRefused(argument: string): boolean {
  // Chromium strips surrounding whitespace before it reads an option, so " --x" is "--x" to it.
  const option = argument.trim()
  return option.startsWith('-') && !/^-(psn_|Apple|NS)/.test(option)
}
