/** Ends work the player called off. */
export class Cancelled extends Error { constructor() { super('Cancelled'); this.name = 'Cancelled' } }
export const isCancelled = (e: unknown) => e instanceof Cancelled
