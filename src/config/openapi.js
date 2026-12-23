import swaggerUi from 'swagger-ui-express';
import { z } from 'zod';
import { loginSchema, registerSchema } from '../validators/auth.validator.js';
import { createActorsSchema } from '../validators/eval.validator.js';
import {
  createOrderSchema,
  updateOrderStatusSchema,
} from '../validators/order.validator.js';
import { askSupportSchema } from '../validators/support.validator.js';

function zodToOpenApiSchema(schema) {
  const jsonSchema = z.toJSONSchema(schema, { target: 'openapi-3.0' });
  delete jsonSchema.$schema;
  return jsonSchema;
}

const errorResponseRef = {
  description: 'Standard error response',
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/ErrorResponse' },
    },
  },
};

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Dispatch API',
    version: '1.0.0',
    description: 'Food-delivery dispatch backend (Phase 1)',
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      RegisterRequest: zodToOpenApiSchema(registerSchema),
      LoginRequest: zodToOpenApiSchema(loginSchema),
      CreateOrderRequest: zodToOpenApiSchema(createOrderSchema),
      UpdateOrderStatusRequest: zodToOpenApiSchema(updateOrderStatusSchema),
      CreateActorsRequest: zodToOpenApiSchema(createActorsSchema),
      AskSupportRequest: zodToOpenApiSchema(askSupportSchema),
      Order: {
        type: 'object',
        required: ['id', 'status', 'total'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          customer_id: { type: 'string', format: 'uuid' },
          restaurant_id: { type: 'string', format: 'uuid' },
          assigned_rider_id: {
            type: 'string',
            format: 'uuid',
            nullable: true,
          },
          status: {
            type: 'string',
            enum: [
              'PLACED',
              'ACCEPTED',
              'READY',
              'PICKED_UP',
              'DELIVERED',
              'CANCELLED',
            ],
          },
          total: { type: 'integer', description: 'Total in integer paise' },
          delivery_lat: { type: 'number' },
          delivery_lng: { type: 'number' },
          created_at: { type: 'string', format: 'date-time' },
          updated_at: { type: 'string', format: 'date-time' },
        },
      },
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message', 'request_id'],
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              request_id: { type: 'string', format: 'uuid' },
              details: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Health check',
        responses: {
          200: { description: 'Service is healthy' },
        },
      },
    },
    '/api/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register a customer account',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/RegisterRequest' },
            },
          },
        },
        responses: {
          201: { description: 'Customer created with JWT' },
          409: errorResponseRef,
          422: errorResponseRef,
        },
      },
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Login with email and password',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/LoginRequest' },
            },
          },
        },
        responses: {
          200: { description: 'Authenticated with JWT' },
          401: errorResponseRef,
          422: errorResponseRef,
        },
      },
    },
    '/api/orders': {
      post: {
        tags: ['Orders'],
        summary: 'Create an order (idempotent)',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateOrderRequest' },
            },
          },
        },
        responses: {
          200: {
            description: 'Existing order returned for replayed Idempotency-Key',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Order' },
              },
            },
          },
          201: {
            description: 'Order created',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Order' },
              },
            },
          },
          400: errorResponseRef,
          401: errorResponseRef,
          403: errorResponseRef,
          422: errorResponseRef,
        },
      },
    },
    '/api/orders/{id}': {
      get: {
        tags: ['Orders'],
        summary: 'Get an order by ID',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          200: {
            description: 'Order details',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Order' },
              },
            },
          },
          401: errorResponseRef,
          403: errorResponseRef,
          404: errorResponseRef,
        },
      },
    },
    '/api/orders/{id}/track': {
      get: {
        tags: ['Orders'],
        summary: 'Stream live order tracking updates (SSE)',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
          {
            name: 'token',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description: 'Optional JWT token for EventSource clients',
          },
        ],
        responses: {
          200: {
            description:
              'Server-Sent Events stream with JSON payloads: {type, order_id, status, rider_id, rider_location, eta_seconds, at}',
            content: {
              'text/event-stream': {
                schema: { type: 'string' },
              },
            },
          },
          401: errorResponseRef,
          403: errorResponseRef,
          404: errorResponseRef,
        },
      },
    },
    '/api/orders/{id}/status': {
      post: {
        tags: ['Orders'],
        summary: 'Transition an order status',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/UpdateOrderStatusRequest' },
            },
          },
        },
        responses: {
          200: {
            description: 'Updated order',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Order' },
              },
            },
          },
          401: errorResponseRef,
          403: errorResponseRef,
          404: errorResponseRef,
          409: errorResponseRef,
          422: errorResponseRef,
        },
      },
    },
    '/api/eval/actors': {
      post: {
        tags: ['Eval'],
        summary: 'Bulk-create test actors (only when ENABLE_EVAL=true)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateActorsRequest' },
            },
          },
        },
        responses: {
          201: { description: 'Actors created with tokens' },
          404: errorResponseRef,
          422: errorResponseRef,
        },
      },
    },
    '/api/riders/{id}/offers': {
      get: {
        tags: ['Riders'],
        summary: 'List pending offers for a rider',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          200: { description: 'Pending offers list' },
          401: errorResponseRef,
          403: errorResponseRef,
        },
      },
    },
    '/api/riders/{id}/offers/{offerId}/accept': {
      post: {
        tags: ['Riders'],
        summary: 'Accept a dispatch offer (Phase 3)',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
          {
            name: 'offerId',
            in: 'path',
            required: true,
            schema: { type: 'string', format: 'uuid' },
          },
        ],
        responses: {
          501: errorResponseRef,
        },
      },
    },
    '/api/support/delays': {
      get: {
        tags: ['Support'],
        summary: 'List active late orders and delay category counts (admin)',
        security: [{ bearerAuth: [] }],
        responses: {
          200: { description: 'Delay summary and late active orders' },
          401: errorResponseRef,
          403: errorResponseRef,
        },
      },
    },
    '/api/support/ask': {
      post: {
        tags: ['Support'],
        summary: 'Ask the AI support bot about an order',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/AskSupportRequest' },
            },
          },
        },
        responses: {
          200: { description: 'Support answer with tools_used and source' },
          400: errorResponseRef,
          401: errorResponseRef,
          403: errorResponseRef,
          429: errorResponseRef,
        },
      },
    },
  },
};

export function mountOpenApiDocs(app) {
  app.get('/openapi.json', (_request, response) => {
    response.json(openApiSpec);
  });

  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
}
