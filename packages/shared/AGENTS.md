# Shared contracts

What the browser and the Workers agree on: request and response types, limits, permission predicates, and rules that must give the same answer on both sides. Rules for the whole repository are in [../../AGENTS.md](../../AGENTS.md).

- **It stands alone.** It imports neither app, touches no DOM, clock, network or storage, and its files have no import cycles. `limits.ts` imports nothing.
- **One file per domain,** in the folder of its subject, exported through `src/index.ts`. Both apps import `@testready/shared`.
- **A type that crosses the network is defined here once.** Where both sides check a value, its zod schema is here and the type derives from it. A schema only a route uses stays in the Worker, typed against the shared type. A comment names the route that sends it.
- **Limits are named here,** grouped by what they bound, with the unit in the name (`promptChars`, `partBytes`, `minuteMs`) and the reason when it is not obvious.
- **Schemas of our own formats are strict** and refuse rather than repair. A format others define, such as Lottie, lets unknown fields through and checks what we use. A refusal the author sees carries `issueParams`, which the browser translates.
- **Never send a key to a learner.** Learners get `itemView` and `learnerLesson`.
- **Keep the browser bundle small.** `mathjs` is imported only by `plot-expression.ts`. The package is `sideEffects: false`.
- **A rule is a pure function** with a test in `tests/` that states the rule as a sentence.
- A change here needs both apps' type checks, and the tests [the test map](../../DEVELOPMENT.md#what-to-run-for-a-change) lists for the file.
