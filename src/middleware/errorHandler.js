import { AppError } from '../utils/AppError.js';

export function errorHandler(error, request, response, next) {
  if (response.headersSent) {
    next(error);
    return;
  }

  let statusCode = 500;
  let code = 'INTERNAL_SERVER_ERROR';
  let message = 'An unexpected error occurred';
  let details;

  if (error instanceof AppError) {
    statusCode = error.statusCode;
    code = error.code;
    message = error.message;
    details = error.details;
  } else if (error?.type === 'entity.parse.failed') {
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Request body contains invalid JSON';
  } else if (error?.type === 'entity.too.large') {
    statusCode = 413;
    code = 'REQUEST_TOO_LARGE';
    message = 'Request body is too large';
  } else {
    console.error(error);
  }

  const errorBody = {
    code,
    message,
    request_id: request.id,
  };

  if (details !== undefined) {
    errorBody.details = details;
  }

  response.status(statusCode).json({ error: errorBody });
}
