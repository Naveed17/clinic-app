/** The message itself, without the "Error invoking remote method '…'" that Electron puts before it. */
export function errorText(message: string): string {
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '');
}
