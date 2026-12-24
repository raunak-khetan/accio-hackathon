import express from 'express';
import { mountOpenApiDocs } from './config/openapi.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { apiRouter } from './routes/index.js';
import { AppError } from './utils/AppError.js';

export const app = express();

app.set('trust proxy', 1);
app.use(requestId);
app.use(
  express.json({
    verify: (request, _response, buffer) => {
      request.rawBody = buffer.toString('utf8');
    },
  }),
);

app.get('/health', (_request, response) => {
  response.json({ status: 'ok' });
});

mountOpenApiDocs(app);

app.use('/api', apiRouter);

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
