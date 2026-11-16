// A readable import error (SPEC §12, B16), with the details listed in the toast's popover.
export class ImportError extends Error {
  constructor(message: string, readonly details: string[] = []) {
    super(message);
    this.name = 'ImportError';
  }
}
