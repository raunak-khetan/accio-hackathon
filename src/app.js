import express from 'express';
import { errorHandler } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { AppError } from './utils/AppError.js';

export const app = express();

app.use(requestId);
app.use(express.json());

app.get('/health', (_request, response) => {
  response.json({ status: 'ok' });
});

app.use((_request, _response, next) => {
  next(
    new AppError({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Route not found',
    }),
  );
});

app.use(errorHandler);
