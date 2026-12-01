/** Thrown for requests that are wrong in a way the visitor can fix; becomes HTTP 4xx. */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
