export class TerminusMcpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TerminusMcpError';
  }
}
