/** What a host takes before it answers 429: in all from one address, and of one form (or of no form) from it. */
export interface Limits {
  form: number;
  address: number;
}

/** A rule of the throttle that a test host breaks. */
export type ThrottleRule =
  | "counts-no-check-challenge"
  | "counts-before-the-form-is-known"
  | "counts-an-account-with-a-form"
  | "looks-at-a-registration-first"
  | "counts-after-the-body"
  | "counts-the-routes-apart"
  | "says-no-retry-after";

/** The counts of a test host's one visitor. Nothing is ever given back: a run is shorter than a throttle's window. */
export class Throttle {
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly limits: Limits | undefined,
    private readonly broken: string | undefined
  ) {}

  private spent(key: string, limit: number): boolean {
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return count > limit;
  }

  /** Counts a request of the address, whatever route it asks. */
  address(route: string): boolean {
    if (this.limits === undefined) return false;
    return this.spent(this.broken === "counts-the-routes-apart" ? `address ${route}` : "address", this.limits.address);
  }

  /** Counts what is asked of a form, or of the account (`""`). */
  form(form: string): boolean {
    if (this.limits === undefined) return false;
    return this.spent(this.broken === "counts-an-account-with-a-form" ? "form" : `form ${form}`, this.limits.form);
  }
}
