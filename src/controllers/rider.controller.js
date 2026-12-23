import { saveLocation } from '../services/location.service.js';
import { acceptOffer as acceptRiderOffer } from '../services/offer.service.js';
import { listRiderOffers } from '../services/rider.service.js';

export async function getOffers(request, response) {
  const result = await listRiderOffers({
    riderId: request.params.id,
    actor: request.user,
  });

  response.status(200).json(result);
}

export async function acceptOffer(request, response) {
  const result = await acceptRiderOffer(
    request.params.id,
    request.params.offerId,
  );
  response.status(200).json(result);
}

export async function updateLocation(request, response) {
  const { lat, lng } = request.body;
  await saveLocation(request.params.id, lat, lng);
  response.status(200).json({ ok: true });
}
