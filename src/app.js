import express from 'express';
import { mountOpenApiDocs } from './config/openapi.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { authRouter } from './routes/auth.routes.js';
import { evalRouter } from './routes/eval.routes.js';
import { orderRouter } from './routes/order.routes.js';
import { riderRouter } from './routes/rider.routes.js';
import { AppError } from './utils/AppError.js';

export const app = express();

app.use(requestId);
app.use(express.json());

app.get('/health', (_request, response) => {
  response.json({ status: 'ok' });
});

mountOpenApiDocs(app);

app.use('/api/auth', authRouter);
app.use('/api/eval', evalRouter);
app.use('/api/orders', orderRouter);
app.use('/api/riders', riderRouter);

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
