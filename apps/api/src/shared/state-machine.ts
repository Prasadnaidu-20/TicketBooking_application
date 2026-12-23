import { IllegalTransitionError } from "../errors/illegal-transition-error.js";

// A state machine is a table: for each state, which events are allowed and where each one leads.
//
// It is keyed by (state, event), not by (from, to), because the same change of state can be
// legal for one reason and illegal for another. A sold seat may become available again because
// of a refund, but never because a hold timer expired: both are "sold -> available", and only
// the event tells them apart.
export interface StateMachineDefinition<State extends string, Event extends string> {
  // Used in error messages: "Cannot apply "expire" to a seat in state "sold"".
  name: string;
  // Every state must be a key. Leaving one out is a compile error, which is the point: a state
  // nobody wrote down is a state nobody decided anything about. An empty object means terminal.
  transitions: Readonly<Record<State, Readonly<Partial<Record<Event, State>>>>>;
}

export interface StateMachine<State extends string, Event extends string> {
  readonly name: string;
  readonly states: readonly State[];
  // The state after applying `event`, or throws IllegalTransitionError. The one way to change state.
  next: (state: State, event: Event) => State;
  can: (state: State, event: Event) => boolean;
  eventsFrom: (state: State) => readonly Event[];
  // No event leads out of it.
  isTerminal: (state: State) => boolean;
  // Is there any event that leads straight from `from` to `to`?
  canMove: (from: State, to: State) => boolean;
}

export function defineStateMachine<State extends string, Event extends string>(
  definition: StateMachineDefinition<State, Event>,
): StateMachine<State, Event> {
  const { name, transitions } = definition;
  const states = Object.keys(transitions) as State[];

  // The types already reject a target that is not a declared state. This guards the same mistake
  // for callers that bypass them (a cast, or data loaded from somewhere untyped), at startup.
  for (const from of states) {
    for (const [event, to] of Object.entries(transitions[from]) as [string, State][]) {
      if (!Object.hasOwn(transitions, to)) {
        throw new Error(
          `State machine "${name}": ${from} --${event}--> "${to}" is not a declared state`,
        );
      }
    }
  }

  // A state that is not in the table means the data does not match the code (for example a
  // status in the database that this version of the program has never heard of). That is a bug,
  // not a client mistake, so it is a plain Error (500), not an IllegalTransitionError (409).
  function eventsOf(state: State): Readonly<Partial<Record<Event, State>>> {
    if (!Object.hasOwn(transitions, state)) {
      throw new Error(`State machine "${name}": unknown state "${state}"`);
    }
    return transitions[state];
  }

  // Object.hasOwn, not `event in row`: an "event" called "constructor" or "toString" must not
  // find the properties every object inherits.
  function lookup(state: State, event: Event): State | undefined {
    const row = eventsOf(state);
    return Object.hasOwn(row, event) ? row[event] : undefined;
  }

  return {
    name,
    states,

    next(state, event) {
      const target = lookup(state, event);
      if (target === undefined) throw new IllegalTransitionError(name, state, event);
      return target;
    },

    can: (state, event) => lookup(state, event) !== undefined,

    eventsFrom: (state) => Object.keys(eventsOf(state)) as Event[],

    isTerminal: (state) => Object.keys(eventsOf(state)).length === 0,

    canMove: (from, to) => Object.values(eventsOf(from)).includes(to),
  };
}
