export function startOrderTracker({ baseUrl, orderId, token }) {
  const controller = new AbortController();
  const counts = {
    snapshot: 0,
    status: 0,
    rider_assigned: 0,
    location: 0,
    end: 0,
  };
  const etas = [];
  let ended = false;

  const donePromise = (async () => {
    try {
      const response = await fetch(`${baseUrl}/api/orders/${orderId}/track`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() ?? '';

        for (const chunk of chunks) {
          const dataLine = chunk
            .split('\n')
            .find((line) => line.startsWith('data: '));
          if (!dataLine) {
            continue;
          }

          const payload = JSON.parse(dataLine.slice(6));
          if (Object.hasOwn(counts, payload.type)) {
            counts[payload.type] += 1;
          }
          if (typeof payload.eta_seconds === 'number') {
            etas.push(payload.eta_seconds);
          }
          if (payload.type === 'end') {
            ended = true;
          }
        }
      }
    } catch {}
  })();

  return {
    orderId,
    counts,
    etas,
    isEnded: () => ended,
    stop: () => controller.abort(),
    wait: () => donePromise,
  };
}
