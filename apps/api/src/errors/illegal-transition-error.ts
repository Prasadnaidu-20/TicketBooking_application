import { AppError } from "./app-error.js";

// Raised when something asks a state machine for a change it does not allow, for example
// expiring a seat that is already sold. 409 Conflict: the request is well-formed, but it
// conflicts with the current state of the resource.
export class IllegalTransitionError extends AppError {
  public readonly machine: string;
  public readonly from: string;
  public readonly event: string;

  constructor(machine: string, from: string, event: string) {
    super(
      409,
      "ILLEGAL_STATE_TRANSITION",
      `Cannot apply "${event}" to a ${machine} in state "${from}"`,
    );

    this.name = "IllegalTransitionError";
    this.machine = machine;
    this.from = from;
    this.event = event;
  }
}
