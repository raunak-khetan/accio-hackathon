import { AppError } from '../utils/AppError.js';

export function validate(schema, target = 'body') {
  return (request, _response, next) => {
    const result = schema.safeParse(request[target]);

    if (!result.success) {
      next(
        new AppError({
          statusCode: 422,
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: result.error.issues.map((issue) => ({
            path: issue.path,
            message: issue.message,
          })),
        }),
      );
      return;
    }

    if (target === 'query') {
      request.validatedQuery = result.data;
    } else {
      request[target] = result.data;
    }

    next();
  };
}
