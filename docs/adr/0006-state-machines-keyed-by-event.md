# ADR 0006: State machines are keyed by (state, event)

- **Status:** Accepted
- **Date:** 2026-12-23
- **Design doc:** §6.3 (booking state machines), §10 (payments), NFR-1.4

(ADR 0005 is reserved by the design doc for refresh-token rotation, written with authentication in M3.)

## Context

A seat, a reservation, an order and a payment each move through a fixed set of states, and illegal
moves are how booking systems end up selling a seat twice. The design doc says each aggregate gets one
module exposing `transition(from, to)` that throws on an illegal pair, and that the whole matrix is
unit-tested.

A pair `(from, to)` is not enough to say what is legal. Take `sold → available`:

- legal when a **refund** frees the seat;
- illegal when a **hold timer expires**. The doc itself says rule 3: "a timer can never revoke a paid seat".

Both are the same pair. A function of `(from, to)` has to allow both or forbid both, so it cannot express
the rule the whole system exists to protect.

## Decision

A state machine is a table keyed by **(state, event)**. `next(state, event)` returns the new state or
throws `IllegalTransitionError`. Events say _why_ a change is happening: `hold`, `expire`, `release`,
`begin_payment`, `confirm_payment`, `refund`.

- The shared primitive is `apps/api/src/shared/state-machine.ts`. Each aggregate defines its own
  machine with it. Nothing else writes a status column.
- Every state must appear in the table (a compile error otherwise). A state with no events is terminal.
- `canMove(from, to)` still exists, for callers that really do only have a pair.
- An illegal transition is `IllegalTransitionError`: HTTP **409**, code `ILLEGAL_STATE_TRANSITION`.
- A state the machine has never heard of (a database value the code does not know) is a **plain
  error** (500), not a 409. It means the data and the code have drifted apart, which is a bug.
- Each machine's test lists the legal transitions by hand and then checks **every** state × event
  combination. The expected table is never derived from the machine under test.

## Alternatives considered

- **`transition(from, to)` as in the design doc.** Cannot tell a refund from an expiry. Rejected for
  that reason alone.
- **A library such as XState.** More than we need: no hierarchy, no side effects in the table, no
  actors. A plain lookup table is about 60 lines, fully understood, and easy to test exhaustively.
- **Only SQL guards (`UPDATE ... WHERE status = 'held'`) with no machine in code.** The legal moves
  would then be implicit across many queries and impossible to test as one matrix.

## Trade-offs

- A small departure from the design doc's signature. The doc's intent (one place, throws, fully
  tested) is kept; only the key changed.
- Events must be named and chosen carefully by callers. Picking the wrong event is now the way to
  make a mistake, and a mistake there is loud (an exception) rather than silent.

## Consequences

- **The machine does not replace the SQL guard.** It says whether a move is _legal_. It cannot make
  it _atomic_: two requests can both read `held`, both pass the machine, and both write. The write
  itself must stay conditional (`UPDATE ... WHERE status = 'held'`, or a row lock) so that exactly one
  wins. Machine for correctness of the rules, database for correctness under concurrency.
- The database `CHECK (status IN (...))` is a second line of defence. In M2, a test will compare each
  `CHECK` list with the machine's `states`, so migrations and code cannot drift apart.
- Callers that must tolerate duplicates (the payment webhook handler in M8) decide for themselves to
  treat an illegal or already-applied event as a no-op. The machine just reports it.
