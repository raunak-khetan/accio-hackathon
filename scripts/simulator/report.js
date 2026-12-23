function isRoughlyDecreasing(etas) {
  if (etas.length <= 1) {
    return true;
  }

  let nonIncreasing = 0;
  for (let i = 1; i < etas.length; i += 1) {
    if (etas[i] <= etas[i - 1]) {
      nonIncreasing += 1;
    }
  }

  return etas[etas.length - 1] <= etas[0] || nonIncreasing >= Math.floor((etas.length - 1) / 2);
}

export function printReport({ stats, trackers }) {
  const createdCount = stats.createdOrders.size;
  const paidCount = stats.paidOrders.size;
  const deliveredCount = stats.deliveredOrders.size;
  const notDeliveredCount = Math.max(0, createdCount - deliveredCount);

  let acceptDelaySum = 0;
  let acceptDelayCount = 0;
  for (const [orderId, acceptedAtMs] of stats.acceptedAt.entries()) {
    const readyAtMs = stats.readyAt.get(orderId);
    if (readyAtMs !== undefined) {
      acceptDelaySum += Math.max(0, acceptedAtMs - readyAtMs);
      acceptDelayCount += 1;
    }
  }

  const avgAcceptSeconds =
    acceptDelayCount > 0
      ? (acceptDelaySum / acceptDelayCount / 1000).toFixed(2)
      : '0.00';

  const doubleAssignments = [];
  for (const [orderId, riders] of stats.acceptedByOrder.entries()) {
    if (riders.size > 1) {
      doubleAssignments.push(orderId);
    }
  }

  console.log('\n=== Tomato Simulator Report ===');
  console.log(`Orders created: ${createdCount}`);
  console.log(`Orders paid: ${paidCount}`);
  console.log(`Orders delivered: ${deliveredCount}`);
  console.log(`Orders not delivered: ${notDeliveredCount}`);
  console.log(`Avg seconds READY -> accepted: ${avgAcceptSeconds}`);
  console.log(`OFFER_EXPIRED count: ${stats.offerExpiredCount}`);
  console.log(`Double assignments: ${doubleAssignments.length}`);
  console.log(`Max orders held by one rider: ${stats.maxHeld}`);

  let unendedStreams = 0;
  console.log('\nTracked SSE streams:');
  for (const tracker of trackers) {
    const ended = tracker.isEnded();
    if (!ended) {
      unendedStreams += 1;
    }
    const decreasing = isRoughlyDecreasing(tracker.etas);
    console.log(
      `  order=${tracker.orderId} counts=${JSON.stringify(tracker.counts)} eta_decreasing=${decreasing} ended=${ended}`,
    );
  }

  return (
    doubleAssignments.length > 0 ||
    stats.overCapacityCount > 0 ||
    unendedStreams > 0
  );
}
