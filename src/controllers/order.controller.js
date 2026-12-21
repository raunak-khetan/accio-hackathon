import {
  changeOrderStatus,
  createOrder,
  getOrder,
} from '../services/order.service.js';

export async function create(request, response) {
  const { order, created } = await createOrder({
    customerId: request.user.id,
    idempotencyKey: request.get('Idempotency-Key'),
    payload: request.body,
  });

  response.status(created ? 201 : 200).json(order);
}

export async function getById(request, response) {
  const order = await getOrder({
    orderId: request.params.id,
    actorId: request.user.id,
    actorRole: request.user.role,
  });

  response.status(200).json(order);
}

export async function updateStatus(request, response) {
  const order = await changeOrderStatus({
    orderId: request.params.id,
    actorId: request.user.id,
    actorRole: request.user.role,
    toStatus: request.body.status,
  });

  response.status(200).json(order);
}
