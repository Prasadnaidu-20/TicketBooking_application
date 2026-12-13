# ADR 0001: Modular monolith

- **Status:** Accepted
- **Date:** 2026-12-12
- **Design doc:** §4 (architecture), §17 (what we are not building)

## Context

Marquee has several distinct areas: auth, users and organizations, venues and events, bookings,
payments, notifications. The question is whether they ship as one deployable or as several services.

The product is operated by one engineer, and for most of its life it is a low-traffic CRUD
application. The scaling problem that matters (a popular on-sale) is contention on shared rows in
one database. More processes do not fix that, and a network boundary between modules would make it
worse by turning a single transaction into a distributed one.

## Decision

One deployable API process (stateless, so it can run N replicas), organised internally as **modules**
with explicit boundaries (`auth`, `users`, `events`, `bookings`, `payments`, ...). A module owns its
tables and exposes functions to other modules; it does not reach into another module's tables.

A second entrypoint (a worker for queue jobs) is added later from the same codebase. That is a
second process of the same application, not a second service.

## Alternatives considered

- **Microservices.** No module has an independent scaling need today. A network boundary turns
  compile errors into runtime incidents, and one engineer cannot operate eight services.
- **A single undifferentiated codebase (no module boundaries).** Cheapest now, but it makes later
  extraction and testing harder, and the booking invariants are easier to protect when payments and
  inventory logic live behind clear interfaces.
- **NestJS-style framework structure.** Gives structure for free but brings decorators and a DI
  container, and learning those would compete with learning the backend itself.

## Trade-offs

- One deploy means one release cadence and one blast radius. A bug in a minor module can take down
  booking.
- Module boundaries are a convention. Nothing but review and lint rules stops a module from importing
  another's internals, so the boundaries need to be enforced deliberately.

## Consequences

- A single Postgres transaction can cover inventory, order and outbox writes, which the booking
  workflow depends on.
- Extraction to a service later is a mechanical step, but only if the boundaries stay clean. The
  trigger for revisiting this is in design doc §17: a module with a genuinely different scaling
  profile or release cadence.
- **Current state:** the code is still small (`routes/`, `errors/`, `db/`). Moving into
  `modules/<name>/` starts with the first real feature (auth).
