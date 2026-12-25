/** A problem the user can understand. Its message is shown on screen. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: { details?: unknown; fields?: Record<string, string> } = {},
  ) {
    super(message);
  }

  get details(): unknown {
    return this.extra.details;
  }
}

export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} was not found`);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, { details });
