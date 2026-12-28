// One alternative decoder, never fabricate heights or swallow cancellation.
export async function decodeWithFallback(blob,encoding,controller,primary,fallback) {
  const {signal}=controller;
  signal.throwIfAborted();
  let primaryError;
  try {
    const result=await primary(blob,encoding,controller);
    signal.throwIfAborted();
    return result;
  } catch(error) {
    signal.throwIfAborted();
    primaryError=error;
  }
  try {
    const result=await fallback(blob,encoding,controller);
    signal.throwIfAborted();
    return result;
  } catch(error) {
    signal.throwIfAborted();
    throw new AggregateError([primaryError,error], 'Both terrain image decoders failed: '+String(primaryError)+'; '+String(error));
  }
}
