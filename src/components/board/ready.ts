/* A thenable that answers at once. `lazy` suspends once on its first render
   even when the chunk is already here, because a promise answers on the next
   tick. Handed this instead, it reads the component in the same render, so a
   part whose chunk was warmed draws at once, with no fallback. `dynamic()`
   takes it too, and calls `.catch` on what `.then` answers, so it answers
   everything a promise does. It never rejects: a value already here cannot
   fail to arrive. */
export function ready<T>(value: T): Promise<T> {
  const thenable = {
    /* The second argument is taken and never called, as `catch` is. */
    then(ok?: ((value: T) => unknown) | null, _fail?: ((reason: unknown) => unknown) | null) {
      return ready(ok ? ok(value) : value);
    },
    catch() {
      return thenable;
    },
    finally(done?: (() => void) | null) {
      done?.();
      return thenable;
    },
    [Symbol.toStringTag]: "Promise",
  };
  return thenable as unknown as Promise<T>;
}
