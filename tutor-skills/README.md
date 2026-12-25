# Tutor skills

The tutor sees the name and description of each enabled skill. It can load the full method with `use_skill`.
Choose the skill by what the learner wants to do next. A learner working on a graph might want a hint, a
correction to their drawing or a complete demonstration.

| Learner request | Skill | What to look for |
| --- | --- | --- |
| “Why does this step work?” | [explain-concept](explain-concept/SKILL.md) | One idea tied to the point of confusion |
| “Plot both curves together.” | [visual-explanation](visual-explanation/SKILL.md) | Shared axes and a cue about where to look |
| “Show a complete example.” | [worked-example](worked-example/SKILL.md) | Decisions in order, a check and a replayable sequence on a board |
| “One hint, please.” | [guided-practice](guided-practice/SKILL.md) | One next move, with the calculation left to the learner |
| “Where did I go wrong?” | [check-my-working](check-my-working/SKILL.md) | The first consequential slip in their attempt |
| “Why was this marked wrong?” | [review-mistakes](review-mistakes/SKILL.md) | The evidence for a grade or a pattern in the visible examples |
| “Quiz me.” | [self-check](self-check/SKILL.md) | A fresh question and time to answer |
| “Can I explain it to you?” | [teach-it-back](teach-it-back/SKILL.md) | Feedback on the learner's own explanation |
| “What should I review?” | [study-review](study-review/SKILL.md) | A concise summary or a plan grounded in available evidence |
| “Where is this rule?” | [reference-lookup](reference-lookup/SKILL.md) | A cited location, or a clear account of what could be verified |

## Use on a site

A new site starts with no skills. The seeded local preview imports and enables the examples.
In **Manage → AI → Tutor skills**, open **New skill** or edit an existing skill, choose **Import SKILL.md**,
select one file, enable it and save. Up to 12 skills can be enabled. The files here never overwrite a site's edits.

When updating the earlier examples, export any customized copies first. Edit the four renamed skills in place.

| Previous name | Import from |
| --- | --- |
| `find-the-rule` | `reference-lookup` |
| `key-concepts` | `study-review` |
| `work-through-mistakes` | `review-mistakes` |
| `worked-solution` | `worked-example` |

Update the four unchanged names in place and add `explain-concept` and `guided-practice` as new skills.
Keep site-wide rules in the system prompt and course-specific methods in the learning's teaching guide.
A skill cannot grant access to tools, records or answer keys.

To try a skill, enable it and ask as a learner: check follow-ups, a question that waits for its answer, and a reply
in words only. Check the result with the models and interface languages your learners use.

## Evaluate changes in the repository

From the repository root, run `pnpm --dir workers run eval:tutor` to parse the skills and list the synthetic cases
and review criteria offline. The prompts are in [tutor-cases.mjs](../workers/scripts/evaluation/tutor-cases.mjs).
Pass `--skills /absolute/path/to/another-set` to compare another directory of skill folders under the same Worker code.

For an optional live run, set `TUTOR_EVAL_ENDPOINT` to an OpenAI-compatible HTTPS API root, `TUTOR_EVAL_MODEL`
to its model ID and `TUTOR_EVAL_KEY` to a test credential in the environment. Live runs send the skill text and
synthetic cases to that provider and can incur charges. They bypass site allowances. Start with a subset.

```sh
pnpm --dir workers run eval:tutor --live --case waiting --case wrong > /tmp/tutor-results.jsonl
```

Omit the case flags to run the full set. Each line records the review criteria, answer or error, tool calls and time.
Compare each answer against its criteria, and repeat variable cases before drawing conclusions. A successful request
alone says little about teaching quality.

The runner uses the assistant's instructions and loop with fixed pages, and only the tools for arithmetic and skills.
It reads no database, and does not exercise retrieval, permissions, links, or the check that holds back a reply that gives
an answer away.
