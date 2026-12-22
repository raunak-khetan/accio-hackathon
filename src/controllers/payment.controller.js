import { handlePaymentWebhook } from '../services/payment.service.js';

export async function webhook(request, response) {
  const result = await handlePaymentWebhook({
    rawBody: request.rawBody,
    signatureHeader: request.get('X-Signature'),
    body: request.body,
  });

  response.status(200).json(result);
}
