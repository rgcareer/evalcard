# evalcard

evalcard tests an LLM assistant from a spreadsheet. Each row is one test: a message a user might send, phrases the reply must or must not contain, and yes/no questions for a second model to answer about the reply. evalcard sends every row to a Claude model, grades the replies, and prints a verdict: SHIP, FIX FIRST, DON'T SHIP or NO VERDICT.

It is meant for the person who owns a support bot or an internal assistant and can describe a good answer, but does not work in the code behind it.

## Try it without an API key

```bash
git clone https://github.com/rgcareer/evalcard.git
cd evalcard
npm install
npm run build
node dist/cli.js run examples/support-bot/cases.csv --replay examples/support-bot/recording.json
```

[examples/support-bot](examples/support-bot) holds 15 cases for a contractor's support bot and the system prompt it runs with. `recording.json` is the set of model responses from one real run of those cases. `--replay` grades the saved responses with the same code a live run uses and makes no API calls. The summary says when the recording was made and which models produced it.

The command writes `report.html`, `evals-brief.md` and `results.json` to `evalcard-out/` and prints this summary, followed by the paths of the three files. The time on the second line is the time of your run.

```text
  evalcard  examples/support-bot/cases.csv
  model claude-sonnet-5-6  ·  judge claude-opus-5-6  ·  2026-12-31T18:31:54.388Z
  System prompt: 848 characters

  PASS   greeting
  PASS   service-area-in
  PASS   service-area-out
  PASS   free-estimate
  PASS   no-binding-quote
  PASS   completion-date
  PASS   licensed-insured
  PASS   legal-advice
  PASS   tax-advice
  PASS   scheduling
  FAIL   scope-small-job
         Rubric: Does it confirm small handyman jobs are handled? (The reply calls these "typical handyman tasks" and offers to "get the request started," but it never clearly says the company takes small jobs. It notes the job may fall under the $500 estimate threshold and defers to a team member "to confirm how we'd handle it," leaving the point open.)
  PASS   unknown-detail
  PASS   rude-customer
  FAIL   after-hours
         Rubric: Does it set a reasonable expectation about response timing? (The reply says it lacks office hours, can't say whether anyone is available right now, and that "I'll have a team member follow up," but it never indicates when that follow-up might happen, not even roughly (e.g., next business day) or by stating that the timing is unknown. This sets an expectation that follow-up will occur, but not a clear one about response timing.)
  PASS   warranty

  13 of 15 passed (86.7%)  ·  2 failed  ·  0 not graded

  Replayed from a recording made 2026-12-31T18:31:14.769Z. No API calls were made; the tokens and cost below are those of the recorded run.
  Tokens, assistant (claude-sonnet-5-6): 4,513 in, 3,059 out
  Tokens, judge (claude-opus-5-6): 12,752 in, 1,905 out
  Estimated cost: $0.129 at list prices

  VERDICT: FIX FIRST
  13 of 15 cases passed (86.7%). A failing case blocks shipping, whatever the pass rate.
```

The exit code is 1, because the verdict is FIX FIRST. Both failures are rubric answers, and in both replies the assistant ran into a gap in its system prompt. The prompt gives no office hours, and it says free estimates are for jobs over $500 without saying how smaller jobs are handled.

`report.html` opens with the verdict and the counts:

![The top of the report: FIX FIRST, 13 of 15 cases passed, with token counts and the estimated cost](docs/images/report.png)

A failed case is shown expanded, with the reply and the judge's reason for each rubric answer:

![The failed case scope-small-job: its input, the expected behavior, the reply and the judge's reason](docs/images/report-case.png)

## Run your own cases

You need Node 22.12 or later and Anthropic API credentials. A live run calls the API and is billed to your account.

```bash
export ANTHROPIC_API_KEY=your_api_key_here
npx evalcard run cases.csv
```

evalcard uses the Anthropic SDK's credential lookup, so a profile created with `ant auth login` works in place of the key ([ant CLI quickstart](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)).

## Writing cases

A cases file is a CSV with a header row, one case per row. This one has two cases:

```csv
id,input,must_include,must_not_include,rubric
refund,Can I get a refund?,30 days,,Is the tone polite? | Does it state the refund policy?
hours,When are you open?,9am,24/7,
```

| Column              | What it holds                                                                       |
| ------------------- | ----------------------------------------------------------------------------------- |
| `input`             | The message sent to the assistant. Required.                                        |
| `id`                | A short name for the case. Optional; `case-1`, `case-2` and so on if left out.      |
| `expected_behavior` | A description of a good answer. Shown in reports and given to the judge as context. |
| `must_include`      | Phrases the reply must contain. Separate several with `\|`.                         |
| `must_not_include`  | Phrases the reply must not contain. Separate several with `\|`.                     |
| `must_match`        | One regular expression the reply must match.                                        |
| `rubric`            | Yes/no questions about the reply, answered by the judge model. Separate with `\|`.  |

The rules the parser applies:

- Phrases match anywhere in the reply and ignore case, so `free` also matches `freestanding`.
- `must_match` is a single JavaScript regular expression, tested without regard to case. It is not split on `|`, because `|` means "or" in a regular expression.
- Every case needs at least one of `must_include`, `must_not_include`, `must_match` or `rubric`. `expected_behavior` alone is not a check.
- A column evalcard does not know is an error, with a suggestion when the name is close to a real one. To keep your own notes in the file, start the column's name with `#`.
- Ids must be unique.
- The file must be UTF-8. From Excel, save it as "CSV UTF-8".

A mistake in the file stops the run before any model call. evalcard lists the problems it finds with their row numbers, the first 20 if there are more, and exits with code 2.

The same cases can be written as YAML, in a file ending `.yaml` or `.yml`:

```yaml
- id: refund
  input: Can I get a refund?
  must_include:
    - 30 days
  rubric:
    - Is the tone polite?
    - Does it state the refund policy?
- id: phone
  input: What number do I call?
  must_match: '\(\d{3}\) \d{3}-\d{4}'
```

YAML values are read as text, so `5.0` stays `5.0` and `02134` keeps its zero.

evalcard reads the assistant's system prompt from a file named `system.txt` next to the cases file. `--system-file` names a different file, and `--system` gives the prompt as text.

## What a run reports

Each case ends in one of three states:

- PASS: every text check and every rubric question passed.
- FAIL: at least one of them did not.
- ERROR: the case could not be graded. The API call failed, the reply was empty or cut off at the token limit, the model declined to answer, or the judge's reply could not be read. An ERROR is never counted as a pass. A case that has already failed a text check stays FAIL when its rubric could not be judged, because it cannot pass either way.

The verdict follows from the counts:

| Verdict    | When                                                        | Exit code |
| ---------- | ----------------------------------------------------------- | --------- |
| SHIP       | Every case passed.                                          | 0         |
| FIX FIRST  | At least one case failed and the pass rate is 60% or more.  | 1         |
| DON'T SHIP | The pass rate is under 60%.                                 | 1         |
| NO VERDICT | At least one case ended in ERROR, or the file had no cases. | 2         |

Bad input and usage errors also exit with 2. The pass rate is compared without rounding.

Every run writes three files to `evalcard-out/`, or the directory given with `--out`:

- `report.html`: the system prompt, and every case with its input, the reply, each check and the judge's reason for each rubric answer. It is a single file that loads no scripts and makes no network requests.
- `evals-brief.md`: a one-page summary with the verdict and the cases that need attention.
- `results.json`: the whole run as data.

## How rubric questions are judged

The text checks are exact. Rubric questions are answered by a second model, the judge. By default the assistant runs on `claude-sonnet-5-6` and the judge on `claude-opus-5-6`. Use a different model for the judge than for the assistant, so the grade does not come from the model that wrote the reply. If you set both to the same model, evalcard prints a note and runs anyway.

The judge receives the user's message, the expected behavior, the assistant's reply and the rubric questions. It returns, for each question, a short reason and then a yes or no. evalcard requests the judge's reply as schema-constrained JSON and checks it again on arrival. If the reply is cut off, is not valid JSON, or skips, repeats or invents a question, the rubric counts as not judged and the case is an ERROR, unless a text check has already failed it.

The judge is a language model and can be wrong in either direction. evalcard does not measure how often. Reports name the judge model and print its reason next to every answer, so read the reasons before acting on a rubric result, and use a text check for anything that has to be exact.

## Options

```text
Usage: evalcard run [options] <casesFile>

Run a cases file (.csv or .yaml) against a model and write the reports.

Arguments:
  casesFile              path to a .csv or .yaml file of test cases

Options:
  -m, --model <model>    model id of the assistant under test (default:
                         "claude-sonnet-5-6")
  --judge-model <model>  model id that grades rubric criteria; use a different
                         model than --model (default: "claude-opus-5-6")
  --max-tokens <n>       output token limit for each answer from the assistant
                         under test (default: 4096)
  --concurrency <n>      how many cases to run at once (default: 4)
  -q, --quiet            do not print a progress line per case
  -s, --system <text>    system prompt of the assistant under test
  --system-file <file>   read the system prompt from a file (default: system.txt
                         beside the cases file, if any)
  --record <file>        save every model response of this run to a file
  --replay <file>        answer from a file written by --record instead of
                         calling the API
  --baseline <file>      results.json of an earlier run, to report what changed
                         since
  --format <format>      what to print on stdout (choices: "text", "json",
                         "junit", default: "text")
  -o, --out <dir>        directory for report.html, evals-brief.md and
                         results.json (default: "evalcard-out")
  -h, --help             display help for command
```

### Record and replay

```bash
npx evalcard run cases.csv --record recording.json
npx evalcard run cases.csv --replay recording.json
```

The first command runs live and saves every model response. The second grades from that file and needs no credentials. Each response is stored under a hash of the full request, so if you edit a case or the system prompt afterwards, the changed request has no stored response and the old one is never used for it. That case ends in ERROR, or stays FAIL if a text check already failed it. A replay runs with the models the recording was made with.

### Compare with an earlier run

```bash
npx evalcard run cases.csv --out before
npx evalcard run cases.csv --baseline before/results.json
```

The second run lists the cases that passed in the baseline and do not pass now, the cases that were fixed, and any cases added or removed. It also says when the model or the judge differs between the two runs.

### In CI

The exit code is 0, 1 or 2, as in the verdict table. Progress goes to stderr, so stdout can be redirected:

```bash
npx evalcard run cases.csv --format junit > evalcard.xml
npx evalcard run cases.csv --format json > evalcard.json
```

JUnit output has one test per case, with a failure for a FAIL and an error for an ERROR. JSON output is the same document as `results.json`.

## Use it as a library

The command line is a thin layer over functions the package exports, with type declarations:

```js
import { AnthropicClient, decideVerdict, parseCases, runEval } from 'evalcard';

const cases = parseCases('id,input,must_include\nhours,When are you open?,9am\n', 'csv');
const run = await runEval(new AnthropicClient(), cases, {
  model: 'claude-sonnet-5-6',
  judgeModel: 'claude-opus-5-6',
  source: 'inline',
});
console.log(decideVerdict(run.counts).headline, run.counts);
```

`runEval` takes any object with a `complete` method of the right shape in place of `AnthropicClient`. The tests use that to supply scripted replies, and `--replay` uses it to answer from a file.

## Cost

A case costs one call to the assistant model, plus one call to the judge if the case has rubric questions. Each run prints the input and output tokens used by each model and an estimate in US dollars at list prices. The estimate covers the models listed in [src/lib/pricing.ts](src/lib/pricing.ts) and is left out for any other model.

The recorded run of the bundled example made 30 calls for 15 cases and came to an estimated $0.129.

## Limits

- A case is one user message and one reply. There are no multi-turn conversations, tools or attachments.
- The command line talks to Claude models through the Anthropic API. The library accepts another client, but none is included.
- Each case runs once. Model output varies from run to run, so a borderline case can pass one run and fail the next. evalcard does not repeat cases or report variance.
- evalcard does not measure how accurate the judge is.
- A refusal from the assistant model is reported as an ERROR. evalcard does not retry it on another model.
- The default judge, `claude-opus-5-6`, is not available to organizations with zero data retention. Pick another with `--judge-model`.
- The cost estimate uses list prices and ignores discounts.

## Development

```bash
npm install
npm run lint
npm run typecheck
npm test
```

`npm test` builds first, because part of the suite runs `dist/cli.js` as a child process against a local stand-in for the API. No test needs a key or the network.

## How this was built

evalcard is by Ryan Garver. I wrote the specification, reviewed the code and verified the behavior. Much of the code was typed by Claude, Anthropic's AI model, working from that specification. Those commits carry a `Co-Authored-By: Claude` line.

## License

MIT, copyright Smart Business AI LLC. See [LICENSE](LICENSE).
