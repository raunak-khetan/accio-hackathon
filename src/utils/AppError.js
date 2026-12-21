export class AppError extends Error {
  constructor({ statusCode = 500, code = 'INTERNAL_SERVER_ERROR', message, details }) {
    super(message ?? 'An unexpected error occurred');
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;

    if (details !== undefined) {
      this.details = details;
    }
  }
}
