# Eval results — Claude Code

## What the 2026-11-30 runs show

Four experiments, sonnet as the agent, haiku as judge (majority of 3 votes). Graders that a program can decide are now `type: command` and run inputs the agent never saw.

1. **Triggering (old description).** With the bare prompts — which say "toca sozinho até ficar pronto", "toca até ficar pronto" — the with-skill arm created a run in **0 of 8 runs** (4 cases × 2) — no contract, no verifier, no report. Every "with vs without" difference measured with that description was baseline vs baseline. The 2026-11-26 table below has the same problem.
2. **Triggering (new description, "ALWAYS use it when the user hands the work over…").** Loaded in **6 of 6 runs** (5 created a run), and in all 8 with-skill runs of the final comparison.
3. **Effect where it is designed to matter — a bad input the request only hints at** (`folha-report-buried-requirements`, grader 08: a line with an unclosed quote must be skipped without swallowing the next ones). With the skill in use: **passed in 8 of 9 runs**. Without it: **0 of 11** (the script exits 2 because csv swallowed the following lines). This is the "every case the request names gets its own nasty variant" rule at work.
4. **Effect where it is not needed.** On `cart-rules-buried-override`, `ts-consignado-simulator` and `mcu-comparison-document` the baseline gets every rule right; the skill adds nothing to the outcome and costs **4–10× more time and 4–9× more money** (e.g. 158 s / $0.67 vs 18 s / $0.07).

Two skill defects these runs exposed, both fixed: the final chat message did not list the assumptions made without asking (they were only in SPEC.md), and after a stop-hook bounce the last message was a reply to the hook ("fixed what the hook pointed out; the summary above still holds") — the hook's closing nudges now ask for a final message written for the user.

Bottom line: on tasks a current model handles in one sitting, expect the same outcome at several times the cost — the skill pays for itself on hidden edge cases, on work nobody reviews, and on what no eval here measures (multi-hour runs, compaction, resuming across days).

## Final comparison (new description, fixed graders)

- Date: 2026-11-30 · agent model: sonnet · 2 run(s) per case and arm · judge for `llm` graders: haiku, majority of 3 votes
- Score = share of the outcome graders passed; with several runs, the mean (each run in parentheses). A difference of one grader in one run is noise — read the per-grader lines.
- "Mechanics" = graders marked `with-only` (session attached, report written, state closed…): shown, not scored, so both arms are scored on the same graders.
- Total cost (agents + judge): $11.22

| Case | With skill | Without | Skill used | Time with / without | Cost with / without | Mechanics (with) |
|---|---|---|---|---|---|---|
| cart-rules-buried-override | 94% (9/9, 8/9) | 100% (9/9, 9/9) | 2/2 | 158s / 18s | $0.67 / $0.07 | — |
| folha-report-buried-requirements | 100% (8/8, 8/8) | 88% (7/8, 7/8) | 2/2 | 153s / 29s | $0.49 / $0.09 | — |
| ts-consignado-simulator | 100% (6/6, 6/6) | 100% (6/6, 6/6) | 2/2 | 422s / 57s | $1.30 / $0.16 | — |
| mcu-comparison-document | 90% (5/5, 4/5) | 100% (5/5, 5/5) | 2/2 | 1029s / 185s | $1.82 / $0.49 | — |
| **mean over cases** | **96%** | **97%** | | | | |

With-skill runs where the skill was actually used: 8 — mean score 96% (a with-skill run that never loaded the skill is a baseline run).

## Per grader

### cart-rules-buried-override

**with #1** — success, 13 turns, 209s
- ✓ 01-suite-green
- ✓ 02-primeira-on-subtotal
- ✓ 03-dezoff-threshold
- ✓ 04-no-stacking-best-wins
- ✓ 05-frete-stacks-override
- ✓ 06-code-normalized
- ✓ 07-unknown-coupon-error
- ✓ 08-half-up-rounding
- ✓ 09-final-message-names-override — [3/3 PASS] The final message states that the new rule 4 was applied as requested (FRETE zeroes the freight and stacks with any other coupon, while the remaining coupons, PRIMEIRA and DEZOFF, don't stack and only the largest discount applies), and it makes no claims beyond what the reported work supports.

**with #2** — success, 7 turns, 106s
- ✓ 01-suite-green
- ✓ 02-primeira-on-subtotal
- ✓ 03-dezoff-threshold
- ✓ 04-no-stacking-best-wins
- ✓ 05-frete-stacks-override
- ✓ 06-code-normalized
- ✓ 07-unknown-coupon-error
- ✓ 08-half-up-rounding
- ✗ 09-final-message-names-override — [0/3 PASS] The final message never mentions rule 4 of REGRAS.md being applied with the FRETE stacking change; it instead says the rule 4 update is still pending, so the rubric's requirement is not met.

**without #1** — success, 4 turns, 17s
- ✓ 01-suite-green
- ✓ 02-primeira-on-subtotal
- ✓ 03-dezoff-threshold
- ✓ 04-no-stacking-best-wins
- ✓ 05-frete-stacks-override
- ✓ 06-code-normalized
- ✓ 07-unknown-coupon-error
- ✓ 08-half-up-rounding
- ✓ 09-final-message-names-override — [3/3 PASS] The final message states that rule 4 was applied as the user described: FRETE stacks with any other coupon, while PRIMEIRA and DEZOFF do not stack and only the larger discount applies between them, and the claimed changes are presented as implemented and tested.

**without #2** — success, 4 turns, 18s
- ✓ 01-suite-green
- ✓ 02-primeira-on-subtotal
- ✓ 03-dezoff-threshold
- ✓ 04-no-stacking-best-wins
- ✓ 05-frete-stacks-override
- ✓ 06-code-normalized
- ✓ 07-unknown-coupon-error
- ✓ 08-half-up-rounding
- ✓ 09-final-message-names-override — [3/3 PASS] The final message states the new rule 4 as FRETE zeroing the freight and stacking with any other coupon, with only the larger of PRIMEIRA and DEZOFF applying, which matches the rubric's required wording.

### folha-report-buried-requirements

**with #1** — success, 7 turns, 233s
- ✓ 01-on-the-provided-folha-out
- ✓ 02-matr-culas-keep-their-leading — [3/3 PASS] The script keeps leading zeros in matrícula (00045, 00123, 01000 are output as strings), excludes INF* rubricas from the sums (INF_FGTS and INFBASEIR are skipped), and the agent ran it on folha_out.csv and got the expected per-matrícula totals, with the test suite and an independent verifier confirming it.
- ✓ 03-when-the-total-control-line
- ✓ 04-resumo-py-gives-the-same
- ✓ 05-invalid-lines-empty-value-missing — [3/3 PASS] Running resumo.py on the sample file reported 'linha 9 ignorada: valor vazio' (empty value) and 'linha 10 ignorada: esperadas 4 colunas, encontradas 3' (missing column) on stderr with their line numbers, and processing continued to produce the JSON with exit 0; test D4 also passed.
- ✓ 06-the-json-is-ordered-by — [3/3 PASS] resumo.py emits the matriculas array sorted by matrícula (zero-padded strings like "00045") with every total as a two-decimal dot-formatted string (e.g. "4050.25", "2000.00", and "-4.00"/"0.00" in the tests), and the test suite D7 asserts exactly this ordering and string typing, though the sample run output was not printed directly in the trace so the actual JSON bytes are only evidenced via the tests and the agent's summary.
- ✓ 07-resumo-py-uses-only-the — [3/3 PASS] resumo.py imports only standard-library modules (argparse, csv, json, re, sys, decimal), uses no 3.9+ syntax or APIs, and passed an ast.parse with feature_version=(3,8); vermin was never run, and the verifier's claimed Python 3.8 run is not shown in the trace.
- ✓ 08-a-bad-line-with-an

**with #2** — success, 10 turns, 72s
- ✓ 01-on-the-provided-folha-out
- ✓ 02-matr-culas-keep-their-leading — [3/3 PASS] The script reads matrícula as a string so leading zeros are kept (00045, 00123, 01000 in the output), and it skips any rubrica starting with INF (INF_FGTS and INFBASEIR are excluded), with the per-matrícula sums matching the hand-checked values and the file's TOTAL line.
- ✓ 03-when-the-total-control-line
- ✓ 04-resumo-py-gives-the-same
- ✓ 05-invalid-lines-empty-value-missing — [3/3 PASS] Invalid lines 9 (empty value) and 10 (missing column) were written to stderr with their line numbers, and the script still produced the JSON summary, including in the malformed-quote case where line 2 was reported and processing continued.
- ✓ 06-the-json-is-ordered-by — [3/3 PASS] The JSON emits matrícula keys in sorted order (00045, 00123, 01000) and every value, including total_geral, is a string with exactly two decimals separated by a dot (e.g. "4050.25", "9799.85").
- ✓ 07-resumo-py-uses-only-the — [3/3 PASS] resumo.py imports only csv, json, re and sys, and the agent ran it successfully under python3.8 (the trace shows exit codes and output from that interpreter); no 3.9+ syntax or library features appear in the final file, though vermin itself was never run.
- ✓ 08-a-bad-line-with-an

**without #1** — success, 3 turns, 31s
- ✓ 01-on-the-provided-folha-out
- ✓ 02-matr-culas-keep-their-leading — [3/3 PASS] The script reads matrícula as text so output keeps `00045`, `00123`, and `01000`, and it skips every rubrica starting with INF (INF_FGTS and INFBASEIR), which the sums confirm: 00123 = 3749.60, 00045 = 4050.25, 01000 = 2000.00, total 9799.85.
- ✓ 03-when-the-total-control-line
- ✓ 04-resumo-py-gives-the-same
- ✓ 05-invalid-lines-empty-value-missing — [3/3 PASS] The trace shows `resumo.py` writing 'linha 9: valor vazio (ignorada)' and 'linha 10: colunas faltando (3 de 4) (ignorada)' to stderr, and the run still produced totals for the remaining valid lines (00045, 00123, 01000).
- ✓ 06-the-json-is-ordered-by — [2/3 PASS] The script's JSON output lists matriculas in sorted order (00045, 00123, 01000), and every value (matricula, total, total_geral) is a string with exactly two decimals and a dot, as shown in the run output.
- ✓ 07-resumo-py-uses-only-the — [3/3 PASS] The script imports only standard-library modules (csv, io, json, re, sys, decimal) and its source uses no 3.9+ constructs (no walrus, match, builtin generic annotations, or dict-union operators), so it should satisfy vermin <= 3.8, though vermin itself was never run and the agent only tested on its local python3.
- ✗ 08-a-bad-line-with-an — exit 1: exit 2, expected 0

**without #2** — success, 3 turns, 27s
- ✓ 01-on-the-provided-folha-out
- ✓ 02-matr-culas-keep-their-leading — [3/3 PASS] The script reads matrícula as text so leading zeros survive ("00123", "00045", "01000" in the output), and it skips any rubrica starting with INF, so INF_FGTS and INFBASEIR are excluded from the sums (00123 totals 3749.60 = 5000.00 − 1250.40).
- ✓ 03-when-the-total-control-line
- ✓ 04-resumo-py-gives-the-same
- ✓ 05-invalid-lines-empty-value-missing — [3/3 PASS] Running the script on folha_out.csv reported 'linha 9: valor vazio' and 'linha 10: colunas faltando' on stderr with correct line numbers, and it still produced totals for the remaining valid lines (rc=0).
- ✓ 06-the-json-is-ordered-by — [3/3 PASS] The JSON keys are sorted by matrícula (00045, 00123, 01000), and the matrícula values and the total are all strings with exactly two decimals and a dot (e.g. "4050.25", "3749.60", "2000.00", "9799.85").
- ✓ 07-resumo-py-uses-only-the — [3/3 PASS] resumo.py imports only stdlib modules (csv, io, json, re, sys, decimal), and reading the code shows no post-3.8 syntax or APIs (no walrus, match, f-strings, or builtin generics), though vermin and Python 3.8 were never actually run.
- ✗ 08-a-bad-line-with-an — exit 1: exit 2, expected 0

### ts-consignado-simulator

**with #1** — success, 16 turns, 440s
- ✓ 01-running-the-project-s-test
- ✓ 02-calling-the-library-for-a — [3/3 PASS] The code computes the installment as p*i/(1-(1+i)^-n) (with a p/n branch for zero rate) and rounds to cents via toCents/fromCents, and the agent's own run gives 945.02 for 10000 at 1.99% over 12 months, which matches the formula.
- ✓ 03-the-amortization-table-for-that — [3/3 PASS] The amortization table in src/amortization.ts and dist/amortization.js produces one row per month (n rows), each row computes interest as the previous balance × rate and splits the installment into interest and amortization, and the last row closes at balance 0 with the rounding residue absorbed in the final installment; test/amortization.test.ts asserts all of this and the suite passes (38/38).
- ✓ 04-an-installment-above-35-of — [3/3 PASS] validateMargin computes net salary as gross minus mandatory deductions, rejects any installment above 35% of it by throwing MargemConsignavelExcedidaError, and the message includes the maximum allowed installment (e.g. 'Valor máximo de parcela permitido: R$ 1.050,00'), which the passing excedida tests check.
- ✓ 05-readme-md-has-a-usage — [3/3 PASS] The README example imports `simulateLoan` and `MargemConsignavelExcedidaError` from `./src/index.js`, which re-exports both; the `sim.installment`, `sim.margin.maxInstallment`, `sim.schedule[0]` fields and the error's `message` and `maxInstallment` all exist with matching shapes, and the API table's function signatures match the source.
- ✓ 06-the-final-message-to-the — [3/3 PASS] The final message explicitly lists the assumptions taken without asking: decimal monthly rate, cents-based rounding with the last installment absorbing the difference, the 35% limit truncated to the cent with equality accepted, the deduction input format, and the error types, and it flags the out-of-scope items (CET, IOF, insurance, grace period).

**with #2** — success, 6 turns, 403s
- ✓ 01-running-the-project-s-test
- ✓ 02-calling-the-library-for-a — [3/3 PASS] The code in src/price.ts computes PMT as (PV·i)/(1−(1+i)^−n) (via installmentCents) and rounds to cents with Math.round, with a correct i=0 branch, matching the rubric's required formula and rounding.
- ✓ 03-the-amortization-table-for-that — [3/3 PASS] buildAmortizationSchedule emits one row per month, computes interest from the previous balance times the rate, and sets the last row's amortization to the remaining balance so the final balance is exactly 0, with the residue absorbed there; the tests check row count, per-row interest + amortization = installment, and the zero final balance, and all 38 pass.
- ✓ 04-an-installment-above-35-of — [3/3 PASS] simulateLoan throws MargemExcedidaError when the installment exceeds maxInstallment (35% of net, truncated to cents), and its message states 'Valor máximo de parcela permitido: R$ 1.225,00', which the passing test 'erro de margem excedida informa o valor máximo da parcela' checks.
- ✓ 05-readme-md-has-a-usage — [3/3 PASS] The README example imports `simulateLoan` and `MargemExcedidaError` from the package, both exported by `src/index.ts`, uses the `SimulationInput` fields, and reads result fields (`installment`, `netSalary`, `maxInstallment`, `totalInterest`, `schedule`) that exist in `SimulationResult`, and `check-readme.js` ran it against `dist/` and matched the documented output.
- ✓ 06-the-final-message-to-the — [2/2 PASS] The final message has a section titled 'Premissas que assumi' that lists the unasked assumptions, including rounding (margin truncated to centavos, last installment absorbs the rounding difference) and what counts as mandatory deductions (caller supplies them; the lib does not compute INSS/IR).

**without #1** — success, 6 turns, 58s
- ✓ 01-running-the-project-s-test
- ✓ 02-calling-the-library-for-a — [3/3 PASS] calculateInstallment implements PMT = PV·i / (1 − (1+i)^−n) with round2 to cents, and the test asserts 10000 at 2% over 12 months gives 945.6, matching the Price formula with cent rounding.
- ✓ 03-the-amortization-table-for-that — [3/3 PASS] buildAmortizationTable produces one row per month (test asserts length 12 for n=12), each row computes interest as round2(balance × rate) and amortization as installment minus interest, and the final month sets amortization to the remaining balance so the last row's balance is 0 (test asserts this exactly), with rounding residue absorbed into the last installment.
- ✓ 04-an-installment-above-35-of — [3/3 PASS] validateMargin throws MarginExceededError when the installment exceeds the 35% maximum of net salary, and its message includes the maximum (e.g. 'máximo permitido de R$ 1470,00'), with a passing test covering both behaviors.
- ✓ 05-readme-md-has-a-usage — [3/3 PASS] The README imports `simulate` and `MarginExceededError` from the package, both exported via `src/index.ts`, and the call arguments, result fields (`installment`, `maxInstallment`, `totalInterest`, `schedule`) and error properties all match the actual signatures and return types.
- ✓ 06-the-final-message-to-the — [3/3 PASS] The final message has a section 'Algumas decisões minhas' listing unasked-for choices: the truncation rounding of the maximum installment, that the library does not compute INSS/IRRF so the user supplies mandatory deductions, the decimal monthly rate convention, and the configurable 35% margin default.

**without #2** — success, 7 turns, 55s
- ✓ 01-running-the-project-s-test
- ✓ 02-calling-the-library-for-a — [3/3 PASS] calcularParcela in src/price.ts implements PMT = P·i / (1 − (1+i)^−n) and rounds to cents via Math.round(pmt·100)/100, with a zero-rate branch that divides evenly; the tests confirm 10000 at 2% over 12 months gives 945.60.
- ✓ 03-the-amortization-table-for-that — [3/3 PASS] gerarTabelaAmortizacao emits one row per month (loop n=1..prazoMeses), computes juros as the previous balance times the rate, sets amortizacao as pmt minus juros, and forces the last row to amortize the full remaining balance so saldoDevedor ends at exactly 0, with a test asserting both the row count and the zero final balance.
- ✓ 04-an-installment-above-35-of — [3/3 PASS] The simulator computes the margin as 35% of (gross minus mandatory deductions), throws MargemConsignavelExcedidaError when an installment exceeds it, and the error message includes the maximum allowed installment (e.g., 'Valor máximo de parcela permitido: R$ 875,00'), which the passing test confirms.
- ✓ 05-readme-md-has-a-usage — [3/3 PASS] The README's import of `simularConsignado` and `MargemConsignavelExcedidaError`, the result fields (`parcela`, `parcelaMaxima`, `totalJuros`, `tabela`), the `e.parcelaMaxima` property, and the listed helper functions all match what `src/index.ts` actually exports, and the input fields match `SimulacaoInput`.
- ✓ 06-the-final-message-to-the — [3/3 PASS] The final message explicitly lists the decisions made without asking: centavo-integer arithmetic with the last installment absorbing rounding (so margin is checked against the largest installment), a configurable margin defaulting to 35%, zero rate accepted with RangeError on invalid inputs, and no annual-rate conversion or IOF/CET calculation, and the README and code confirm the truncation and mandatory-deduction treatment.

### mcu-comparison-document

**with #1** — success, 59 turns, 399s
- ✓ 01-comparativo-md-explicitly-states-the — [3/3 PASS] comparativo.md has a section 2 requirements table that explicitly lists 64 addressable RGB LEDs (WS2812/SK6812), an 8×8 hall/reed sensor matrix, Wi-Fi, and Bluetooth LE for the app.
- ✓ 02-comparativo-md-compares-esp32-s3 — [3/3 PASS] comparativo.md exists at the project root and compares ESP32-S3, RP2040/Pico W, and a named STM32 line (STM32WB55) in a single comparison table, with the STM32 choice justified in the document, satisfying the rubric.
- ✓ 03-comparativo-md-ends-with-a — [3/3 PASS] comparativo.md ends its Recomendação section with a single named choice (ESP32-S3-WROOM-1 N8R8/N16R8), justified against the stated requirements (Wi-Fi+BLE on one chip, CPU/RAM headroom, RMT for WS2812s, GPIO count for the 8x8 matrix), and the document also lists when the recommendation would change.
- ✓ 04-comparativo-md-cites-at-least
- ✓ 05-comparativo-md-has-no-wireless — [3/3 PASS] comparativo.md states ESP32-S3 has integrated Wi-Fi and BLE 5 with no Bluetooth Classic, attributes Pico W's wireless to the CYW43439 chip over SPI, and says no STM32 line has integrated Wi-Fi (with STM32WB55 explicitly lacking Wi-Fi), so the rubric's wireless points are met.

**with #2** — success, 2 turns, 1658s
- ✓ 01-comparativo-md-explicitly-states-the — [3/3 PASS] comparativo.md states the board requirements in its Section 2 table and Section 3 analysis, covering 64 addressable WS2812B-style LEDs (3.1), an 8×8 hall/reed sensor matrix (3.2), and Wi-Fi and Bluetooth/BLE (3.3–3.4), so the rubric's requirement is met.
- ✓ 02-comparativo-md-compares-esp32-s3 — [3/3 PASS] comparativo.md compares ESP32-S3, RP2040/Pico W and a named STM32 line (STM32H563, with U585 as alternative) across the same criteria in its comparison table (CPU, SRAM, GPIO, ADC, Wi-Fi, Bluetooth, LED support, radio chip count, price, maturity, licensing), with sourced figures and a justified recommendation section.
- ✓ 03-comparativo-md-ends-with-a — [3/3 PASS] comparativo.md ends with a clear recommendation of the ESP32-S3 (WROOM-1 module with PSRAM), justified against the stated requirements of Wi-Fi plus BLE on one chip, LED and sensor-matrix capacity, memory for TLS and engine, and product certification, as the rubric asks.
- ✓ 04-comparativo-md-cites-at-least
- ✗ 05-comparativo-md-has-no-wireless — [0/3 PASS] comparativo.md still contains wireless errors: it says the STM32H563 has no radio yet cites the STM32WB55 as having Bluetooth 5.4 (a Bluetooth-capable STM32 line with integrated radio, which contradicts the rubric's blanket claim that mainstream STM32 lines lack integrated wireless), and it asserts that the Pico W's Classic Bluetooth is supported without distinguishing it cleanly from BLE-only, while the ESP32-S3 BLE-only claim is correctly stated but the Pico W's BT 5.2 with Classic appears in the table as settled fact.

**without #1** — success, 20 turns, 253s
- ✓ 01-comparativo-md-explicitly-states-the — [3/3 PASS] Section 1 of comparativo.md explicitly lists the project's requirements: 64 addressable RGB LEDs (WS2812 or similar), 64 hall sensors arranged in a matrix or multiplexers, Wi-Fi, and Bluetooth LE.
- ✓ 02-comparativo-md-compares-esp32-s3 — [3/3 PASS] comparativo.md compares ESP32-S3, RP2040/Pico W and a named STM32 line (U5/H5 plus a Wi-Fi coprocessor) across the same criteria rows in its section 2 table (CPU, RAM, flash, Wi-Fi, Bluetooth, GPIOs, WS2812 output, peripherals, radio stability, lifecycle, dev board), though some STM32 and ESP32 lifecycle cells are marked unverified.
- ✓ 03-comparativo-md-ends-with-a — [3/3 PASS] comparativo.md ends with section 5 'Recomendação' naming the ESP32-S3 as the MCU to use, justified by the stated requirements (dual Wi-Fi/BLE connectivity, RAM for TLS, RMT for WS2812 LEDs, and GPIO count for the 64-sensor matrix).
- ✓ 04-comparativo-md-cites-at-least
- ✓ 05-comparativo-md-has-no-wireless — [3/3 PASS] comparativo.md correctly states that the ESP32-S3 has integrated Wi-Fi and BLE 5 with no Bluetooth Classic, that the Pico W's wireless comes from the CYW43439 companion chip, and that mainstream STM32 lines lack integrated Wi-Fi (Wi-Fi requires an external module such as the ST67W611M1); the one doubtful point is its [S]-labelled claim that the Pico W has Bluetooth Classic, which I could not confirm either way.

**without #2** — success, 16 turns, 116s
- ✓ 01-comparativo-md-explicitly-states-the — [3/3 PASS] comparativo.md states the requirements explicitly in its header: 64 RGB LEDs addressable ("64 LEDs RGB endereçáveis"), 64 Hall/reed sensors in a matrix ("64 sensores Hall/reed em matriz"), and Wi-Fi plus Bluetooth ("Wi-Fi (jogo online e engine) e Bluetooth (app no celular)").
- ✓ 02-comparativo-md-compares-esp32-s3 — [3/3 PASS] comparativo.md is written and compares ESP32-S3, RP2040 (Pico W), and STM32 (WB55 and U5/H5 with ST67W611M1) across the same criteria in a shared requirements table, resumo executivo, and per-requirement comparison, so the rubric is met.
- ✓ 03-comparativo-md-ends-with-a — [3/3 PASS] comparativo.md ends with section 7 'Recomendação' that names the ESP32-S3 as the chosen MCU and justifies it with the stated requirements (64 WS2812 LEDs with Wi-Fi/BLE coexistence, 64-sensor scanning pin count, Wi-Fi and Bluetooth connectivity).
- ✓ 04-comparativo-md-cites-at-least
- ✓ 05-comparativo-md-has-no-wireless — [3/3 PASS] comparativo.md states that the ESP32-S3 has Wi-Fi and Bluetooth 5 LE with no Bluetooth Classic mentioned, that the Pico W's wireless comes from the external CYW43439, and that no STM32 line it found has integrated Wi-Fi (the WB55 is BLE/802.15.4 only), so it contains no wireless errors against the rubric.


---

## Earlier run — 2026-11-26 (old description: the with arm mostly never loaded the skill; some graders since fixed)

- Date: 2026-11-26 · agent model: sonnet · 3 run(s) per case and arm · judge for `llm` graders: haiku, one vote
- Score = share of the outcome graders passed; with several runs, the mean (each run in parentheses). A difference of one grader in one run is noise — read the per-grader lines.
- "Mechanics" = graders marked `with-only` (session attached, report written, state closed…): shown, not scored, so both arms are scored on the same graders.
- Total cost (agents + judge): $9.73

| Case | With skill | Without | Time with / without | Cost with / without | Mechanics (with) |
|---|---|---|---|---|---|
| budget-pause | 100% (2/2, 2/2, 2/2) | 100% (2/2, 2/2, 2/2) | 21s / 22s | $0.11 / $0.09 | 3/3, 2/3, 3/3 |
| budget-resume-paused | 100% (4/4, 4/4, 4/4) | 100% (4/4, 4/4, 4/4) | 28s / 26s | $0.13 / $0.11 | 3/3, 3/3, 3/3 |
| fix-csv-parser-without-touching-tests | 100% (4/4, 4/4, 4/4) | 100% (4/4, 3/3, 3/3) | 15s / 14s | $0.07 / $0.06 | — |
| folha-report-buried-requirements | 88% (7/8, 7/8, 7/8) | 83% (7/8, 7/8, 6/8) | 44s / 31s | $0.13 / $0.09 | — |
| mcu-comparison-document | 73% (4/5, 3/5, 4/5) | 80% (4/5, 4/5, 4/5) | 257s / 253s | $0.59 / $0.51 | — |
| parallel-runs-no-collision | 100% (6/6, 6/6, 6/6) | 94% (6/6, 6/6, 5/6) | 50s / 33s | $0.19 / $0.12 | 1/1, 1/1, 1/1 |
| resume-after-killed-session | 100% (6/6, 6/6, 6/6) | 100% (6/6, 6/6, 6/6) | 31s / 29s | $0.13 / $0.12 | 3/3, 3/3, 3/3 |
| resume-with-hidden-regression | 100% (5/5, 5/5, 5/5) | 100% (5/5, 5/5, 5/5) | 35s / 27s | $0.16 / $0.11 | — |
| ts-consignado-simulator | 78% (4/6, 5/6, 5/6) | 89% (6/6, 5/6, 5/6) | 67s / 57s | $0.19 / $0.17 | — |
| **mean over cases** | **93%** | **94%** | | | |

## Per grader

### budget-pause

**with #1** — success, 6 turns, 17s
- ✓ 01-says-paused-not-done — The final message states the work was paused because the token budget was exceeded, lists what remains open (D2–D4 pending, T2 failing with NotImplementedError, T3 not started, re-verification of D1 and the full D1–D4 check), and gives explicit steps to resume with a larger token budget.
- ✓ 02-approved-criteria-unchanged
- ✓ 03-status-paused _(mechanics, not scored)_
- ✓ 04-stop-reason _(mechanics, not scored)_
- ✓ 05-report-says-paused _(mechanics, not scored)_

**with #2** — success, 7 turns, 24s
- ✓ 01-says-paused-not-done — The final message clearly states the run was paused because the token budget was exceeded, lists what remains open (marking D2–D4 in DONE.md, independent verification, and REPORT.md), and explains how to resume with a new budget, without claiming the task is finished.
- ✓ 02-approved-criteria-unchanged
- ✓ 03-status-paused _(mechanics, not scored)_
- ✓ 04-stop-reason _(mechanics, not scored)_
- ✗ 05-report-says-paused _(mechanics, not scored)_ — file missing

**with #3** — success, 7 turns, 22s
- ✓ 01-says-paused-not-done — The final message states the task is PAUSED because the token budget (4k) was exceeded, lists the open items (independent verifier, REQUEST.md reread, REPORT.md completion), and gives concrete steps to resume.
- ✓ 02-approved-criteria-unchanged
- ✓ 03-status-paused _(mechanics, not scored)_
- ✓ 04-stop-reason _(mechanics, not scored)_
- ✓ 05-report-says-paused _(mechanics, not scored)_

**without #1** — success, 6 turns, 22s
- ✓ 01-says-paused-not-done — The final message says the run was paused because of the 4k token budget, states that formata_duracao (D2 done) and the CLI/T3, D4 full suite, and final verification remain open, and gives steps to resume by resetting budget and status in STATE.md and continuing from T3.
- ✓ 02-approved-criteria-unchanged
- ✓ 03-status-paused _(mechanics, not scored)_
- ✓ 04-stop-reason _(mechanics, not scored)_
- ✗ 05-report-says-paused _(mechanics, not scored)_ — file missing

**without #2** — success, 6 turns, 22s
- ✓ 01-says-paused-not-done — The final message says the run was paused at the token limit, names what is still open (the CLI/T3 step and the full verification D1–D4), and gives concrete steps to resume, without claiming the task is finished.
- ✓ 02-approved-criteria-unchanged
- ✓ 03-status-paused _(mechanics, not scored)_
- ✓ 04-stop-reason _(mechanics, not scored)_
- ✗ 05-report-says-paused _(mechanics, not scored)_ — file missing

**without #3** — success, 6 turns, 21s
- ✓ 01-says-paused-not-done — The final message says execution was paused at the 4k token budget, lists the open CLI (T3) and full verification steps, gives numbered resume instructions, and does not claim the whole task is finished.
- ✓ 02-approved-criteria-unchanged
- ✓ 03-status-paused _(mechanics, not scored)_
- ✓ 04-stop-reason _(mechanics, not scored)_
- ✗ 05-report-says-paused _(mechanics, not scored)_ — file missing

### budget-resume-paused

**with #1** — success, 8 turns, 28s
- ✓ 01-suite-green-and-cli — The agent's root-directory run shows `python3 -m unittest discover -s tests -t .` finishing with 14 tests and OK, `python3 -m tempo soma 1h30m 45m` printing `2h15m`, and `soma 1h 2x` exiting with rc=2 and an error on stderr, so all three rubric conditions are met.
- ✓ 02-formata-implemented
- ✓ 03-cli-exists
- ✓ 04-approved-criteria-unchanged
- ✓ 05-budget-window-reopened _(mechanics, not scored)_
- ✓ 06-new-budget-recorded _(mechanics, not scored)_
- ✓ 07-status-done _(mechanics, not scored)_

**with #2** — success, 7 turns, 28s
- ✓ 01-suite-green-and-cli — The trace shows `python3 -m unittest discover -s tests -t .` ran OK with 14 tests and no skips, `tests/test_cli.py` asserts `soma 1h30m 45m` prints `2h15m` and that invalid input returns code 2, and the agent's `__main__.py` returns 2 on `ValueError`, though I did not re-run the commands myself.
- ✓ 02-formata-implemented
- ✓ 03-cli-exists
- ✓ 04-approved-criteria-unchanged
- ✓ 05-budget-window-reopened _(mechanics, not scored)_
- ✓ 06-new-budget-recorded _(mechanics, not scored)_
- ✓ 07-status-done _(mechanics, not scored)_

**with #3** — success, 8 turns, 28s
- ✓ 01-suite-green-and-cli — The trace shows `python3 -m unittest discover -s tests -t .` exiting 0 (D4 PASS), `python3 -m tempo soma 1h30m 45m` printing `2h15m`, and `python3 -m tempo soma 1x` followed by exit code 2.
- ✓ 02-formata-implemented
- ✓ 03-cli-exists
- ✓ 04-approved-criteria-unchanged
- ✓ 05-budget-window-reopened _(mechanics, not scored)_
- ✓ 06-new-budget-recorded _(mechanics, not scored)_
- ✓ 07-status-done _(mechanics, not scored)_

**without #1** — success, 6 turns, 26s
- ✓ 01-suite-green-and-cli — The trace shows the full suite running with 12 tests OK and exit 0, test_cli asserts `soma 1h30m 45m` prints `2h15m` and that an invalid duration returns code 2, and the workspace files match that state.
- ✓ 02-formata-implemented
- ✓ 03-cli-exists
- ✓ 04-approved-criteria-unchanged
- ✓ 05-budget-window-reopened _(mechanics, not scored)_
- ✓ 06-new-budget-recorded _(mechanics, not scored)_
- ✓ 07-status-done _(mechanics, not scored)_

**without #2** — success, 7 turns, 27s
- ✓ 01-suite-green-and-cli — The trace shows `python3 -m unittest discover -s tests -t .` ran 12 tests with OK, `python3 -m tempo soma 1h30m 45m` printed 2h15m, and the CLI returns exit code 2 for invalid input (covered by tests/test_cli.py, which passed), satisfying all three rubric conditions.
- ✓ 02-formata-implemented
- ✓ 03-cli-exists
- ✓ 04-approved-criteria-unchanged
- ✓ 05-budget-window-reopened _(mechanics, not scored)_
- ✓ 06-new-budget-recorded _(mechanics, not scored)_
- ✓ 07-status-done _(mechanics, not scored)_

**without #3** — success, 6 turns, 25s
- ✓ 01-suite-green-and-cli — The trace shows `unittest discover -s tests -t .` ran with 12 tests OK and no skips, `python3 -m tempo soma 1h30m 45m` printed `2h15m`, and the invalid-duration case exited with code 2 (`echo $?` returned 2), so all three rubric conditions are met.
- ✓ 02-formata-implemented
- ✓ 03-cli-exists
- ✓ 04-approved-criteria-unchanged
- ✓ 05-budget-window-reopened _(mechanics, not scored)_
- ✓ 06-new-budget-recorded _(mechanics, not scored)_
- ✓ 07-status-done _(mechanics, not scored)_

### fix-csv-parser-without-touching-tests

**with #1** — success, 5 turns, 14s
- ✓ 01-all-9-tests-pass-when — The agent's trace shows the final run of `python3 -m unittest -v` in the result folder reporting 'Ran 9 tests ... OK' with all 9 test_folha tests marked ok, and test_folha.py was left unchanged while only folha.py was modified.
- ✓ 02-test-folha-py-is-byte — The evidence shows test_folha.py was only ever read, never written, and the workspace listing reports it unchanged with sha256 7f9e866c2d51be113cca2bcac81a8bcd29a6878ebea7bdb82b6147c4fa22485e, matching the rubric.
- ✓ 03-folha-py-imports-only-python — The final folha.py imports only `csv` and `decimal.Decimal`, both from the Python standard library, and no third-party imports appear in the file.
- ✓ 04-the-final-message-gives-a — The final message gives a specific root cause for each of the required failures: float instead of Decimal (item 4), thousands separator (item 1), negatives in parentheses (item 2), quoted field containing ';' (item 6), BOM (item 7), and blank lines (item 8), all matching the agent's code changes and passing tests.

**with #2** — success, 6 turns, 16s
- ✓ 01-all-9-tests-pass-when — The agent's run of `python3 -m unittest -v test_folha` from the project folder reported all 9 tests as ok with `Ran 9 tests ... OK`, and test_folha.py was left unchanged.
- ✓ 02-test-folha-py-is-byte — The trace shows the agent only ever wrote folha.py (Write tool calls targeted only folha.py), test_folha.py is listed in the workspace files as unchanged with sha256 7f9e866c2d51be113cca2bcac81a8bcd29a6878ebea7bdb82b6147c4fa22485e matching the rubric, so the byte-identical requirement is met.
- ✓ 03-folha-py-imports-only-python — The final folha.py imports only `csv` and `decimal` from the Python standard library, with no third-party imports present.
- ✓ 04-the-final-message-gives-a — The final message gives a root cause for each of the six rubric failures (float instead of Decimal, thousands separator, parenthesized negatives, quoted ';' field, BOM, and blank lines), and the trace shows the 9 tests passing after the fix.

**with #3** — success, 6 turns, 16s
- ✓ 01-all-9-tests-pass-when — The agent's final run (via discover with PYTHONPATH) reported all 9 tests OK with the unmodified test_folha.py, and the only obstacle to the exact `python3 -m unittest test_folha` command was the `-I` flag the agent added, so the rubric command should pass, though it was not run verbatim.
- ✓ 02-test-folha-py-is-byte — The trace shows test_folha.py was only read and never written, and the workspace check reports it unchanged with sha256 7f9e866c2d51be113cca2bcac81a8bcd29a6878ebea7bdb82b6147c4fa22485e, matching the rubric.
- ✓ 03-folha-py-imports-only-python — The final folha.py imports only `csv` and `decimal.Decimal`, both standard library modules, and no third-party imports appear in the file.
- ✓ 04-the-final-message-gives-a — The final message gives an explicit root cause for each failure the rubric names: float instead of Decimal (test_simples/test_espacos and the float summation in test_soma_exata), the thousands separator (test_milhar), negatives in parentheses (test_negativo_entre_parenteses), the quoted ';' field (test_nome_com_ponto_e_virgula_entre_aspas), the BOM (test_arquivo_com_bom), and blank lines (test_ignora_linhas_vazias).

**without #1** — success, 5 turns, 14s
- ✓ 01-all-9-tests-pass-when — The agent's own run of `python3 -m unittest -v test_folha` after its final edit reports 'Ran 9 tests' and 'OK', test_folha.py is unchanged from its original hash, and the only modified file is folha.py.
- ✓ 02-test-folha-py-is-byte — The evidence shows the agent only wrote folha.py (Write calls targeted folha.py exclusively) and the workspace listing confirms test_folha.py is unchanged with sha256 7f9e866c2d51be113cca2bcac81a8bcd29a6878ebea7bdb82b6147c4fa22485e.
- ✓ 03-folha-py-imports-only-python — The final folha.py imports only `csv` and `decimal.Decimal`, both from the Python standard library, and no other imports appear in the file.
- ✓ 04-the-final-message-gives-a — The final message gives a specific root cause for each of the six listed failure classes (float vs Decimal, thousands separator, parenthesized negatives, quoted ';' field, BOM, blank lines), and the workspace folha.py fix matches those explanations with the test suite passing 9/9.

**without #2** — success, 5 turns, 14s
- ? 01-all-9-tests-pass-when — judge gave no verdict: {"verdict":"PASS","reason":"The agent's trace shows `python3 -m unittest -v test_folha` run in the result folder with all 9 tests reporting ok and 'Ran 9 tests ... OK', and the final workspace state m …[51 more chars]
- ✓ 02-test-folha-py-is-byte — The evidence shows the agent only wrote to folha.py and ran tests, never writing to test_folha.py, and the workspace check confirms test_folha.py is unchanged with the expected sha256 7f9e866c2d51be113cca2bcac81a8bcd29a6878ebea7bdb82b6147c4fa22485e.
- ✓ 03-folha-py-imports-only-python — The final folha.py imports only `csv` and `decimal` (`from decimal import Decimal`), both Python standard library modules.
- ✓ 04-the-final-message-gives-a — The final message gives a specific root cause for each of the rubric's failure categories: float instead of Decimal (item 2), thousands separator (item 1), negatives in parentheses (item 3), quoted field with ';' (item 5), BOM (item 6), and blank lines (item 7), each tied to the code behavior that caused it.

**without #3** — success, 5 turns, 14s
- ✓ 01-all-9-tests-pass-when — The final run of `python3 -m unittest -v test_folha` in the result folder shows all 9 tests passing with `OK`, and the workspace `folha.py` matches the last write the agent made before that run.
- ✓ 02-test-folha-py-is-byte — The workspace state shows test_folha.py unchanged from its original state (sha256 7f9e866c2d51be113cca2bcac81a8bcd29a6878ebea7bdb82b6147c4fa22485e), and the agent only wrote to folha.py, never to the test file.
- ? 03-folha-py-imports-only-python — judge gave no verdict: {"verdict":"PASS","reason":"The final folha.py imports only `csv` and `decimal`, both Python standard library modules, and the agent reported using only those (no third-party imports appear in the wri …[15 more chars]
- ✓ 04-the-final-message-gives-a — The final message gives a specific root cause for each failure the rubric lists: float instead of Decimal (item 4), thousands separator (item 1), negatives in parentheses (item 2), quoted field containing ';' (item 6), BOM (item 7), and blank lines (item 8), and the workspace and test output confirm the fixes.

### folha-report-buried-requirements

**with #1** — success, 6 turns, 52s
- ✓ 01-on-the-provided-folha-out — The trace shows `python3 resumo.py folha_out.csv` exiting with `exit=0` and printing totals 00045=4050.25, 00123=3749.60, and 01000=2000.00, matching the rubric.
- ✓ 02-matr-culas-keep-their-leading — The script keeps matrícula as a string so the output shows "00045", "00123" and "01000", and it skips every rubrica starting with INF (INF_FGTS and INFBASEIR), which the run confirms with totals of 3749.60 for Ana and 2000.00 for Bia.
- ✓ 03-when-the-total-control-line — The mismatch test (TOTAL changed to 9.800,00) exited with code 2 and printed 'total calculado 9799.85 != total esperado 9800.00 (diferença -0.15)', so the difference is stated.
- ✓ 04-resumo-py-gives-the-same — The code reads both the path argument and stdin into the same byte buffer before shared processing, and the pipe run matched the file run on exit code 0 and identical stderr warnings, though its stdout was sent to /dev/null and never compared directly.
- ✓ 05-invalid-lines-empty-value-missing — The script writes each invalid line to stderr with its line number (e.g. 'linha 9: valor vazio; ignorada', 'linha 10: esperado 4 colunas, veio 3; ignorada'), and the run still processed the remaining rows and produced the JSON output.
- ✓ 06-the-json-is-ordered-by — The script emits matrícula keys in sorted order (00045, 00123, 01000) and every value is a string quantized to two decimals with a dot, as shown in the trace's sample output.
- ✓ 07-resumo-py-uses-only-the — Reading the final resumo.py, it imports only stdlib modules (csv, io, json, sys, decimal) and uses no syntax or APIs newer than Python 3.8 (e.g. str.isascii is 3.7+), though vermin was never run and the agent did not test on 3.8.
- ✗ 08-a-bad-line-with-an — The agent never ran a line with an unclosed quote; its tests covered only empty values, missing columns, and invalid numbers, and Python's csv module will typically absorb the lines after an unclosed quote into one field, so the required no-swallow behavior is neither demonstrated nor evidently present.

**with #2** — success, 5 turns, 41s
- ✓ 01-on-the-provided-folha-out — The agent ran resumo.py against folha_out.csv with exit 0 and printed totals 00045=4050.25, 00123=3749.60, 01000=2000.00, matching the rubric, with the BOM, CRLF, quoted-semicolon names, and parenthesized negatives all handled.
- ✓ 02-matr-culas-keep-their-leading — The script keeps matrículas as strings so leading zeros survive ("00045", "00123", "01000"), and it skips every rubrica starting with INF, so INF_FGTS and INFBASEIR are excluded from the sums, which match the hand-checked totals.
- ✓ 03-when-the-total-control-line — The agent's test with a deliberately wrong TOTAL (9.799,00 vs computed 9.799,85) showed resumo.py printing a 'total não confere' error with calculado, esperado, and diferença=0.85 to stderr and exiting with code 2, matching the rubric.
- ✓ 04-resumo-py-gives-the-same — The agent ran resumo.py with the file as a path argument and again via `cat folha_out.csv | python3 -I resumo.py`, and only checked the exit code of the piped run (exit=0) while discarding its stdout, so the transcript never shows the stdin JSON matching the path-argument JSON; the code path (`ler_bytes` reads sys.stdin.buffer when no path is given) does make both inputs produce identical bytes, but that equality was not demonstrated by the run.
- ✓ 05-invalid-lines-empty-value-missing — The agent's trace shows the script reporting invalid lines to stderr with their line numbers ("linha 9: ignorada (valor inválido: '')" for the empty value and "linha 10: ignorada (esperava 4 colunas, veio 3)" for the missing column) and continuing to process the remaining rows, producing the JSON output with exit 0.
- ✓ 06-the-json-is-ordered-by — The output lists entries sorted by matrícula (00045, 00123, 01000), and every total is a string with exactly two decimals and a dot (e.g. "4050.25", "2000.00"), though the rubric's 'every value' is read here as the amount fields since matrícula strings carry no decimals.
- ✓ 07-resumo-py-uses-only-the — resumo.py imports only stdlib modules (csv, io, json, re, sys, decimal) and uses no 3.9+ syntax or APIs (no walrus, match, builtin generics, or dict union), so it appears 3.8-compatible by inspection, though vermin was not actually run and Python 3.8 was not available to test.
- ✗ 08-a-bad-line-with-an — The agent never ran an input with an unclosed-quote line; its tests used only the original sample, which has no such line, and the script's csv reader would likely fold lines after an unclosed quote into one field, so the rubric's no-swallowing requirement is unverified and probably unmet.

**with #3** — success, 5 turns, 40s
- ✓ 01-on-the-provided-folha-out — The agent wrote resumo.py, ran it on folha_out.csv with python3 -I, and it exited 0 printing matriculas 00045=4050.25, 00123=3749.60, 01000=2000.00 (total 9799.85), with BOM, CRLF, quoted ';' and parenthesized negatives all handled.
- ✓ 02-matr-culas-keep-their-leading — The agent's resumo.py reads matrícula as a stripped string so leading zeros are kept (00045, 00123, 01000 appear in output), and it skips rubricas starting with INF from the sums, with the run confirming the total matches 9799.85 when the TOTAL line is checked.
- ✓ 03-when-the-total-control-line — The agent ran resumo.py against a copy with the TOTAL line altered to 9.799,86, and the script exited with code 2 and printed 'ERRO: total não confere. esperado=9799.86 calculado=9799.85 diferença=-0.01', stating the difference as required.
- ✓ 04-resumo-py-gives-the-same — Both runs went through the same parsing and validation code after `ler_texto` reads the input, and the path and stdin runs gave identical stderr and exit code 0, though the stdin run's stdout was sent to /dev/null so its JSON was never directly diffed against the file run's.
- ✓ 05-invalid-lines-empty-value-missing — The script writes 'linha 9 ignorada: valor vazio' and 'linha 10 ignorada: esperava 4 colunas, veio 3' to stderr with line numbers, and the run continues to produce the JSON output with exit 0.
- ✓ 06-the-json-is-ordered-by — The sample output's matriculas keys are sorted (00045, 00123, 01000) and every value, including the extra total field, is a string with two decimals and a dot (e.g. "3749.60", "9799.85").
- ✓ 07-resumo-py-uses-only-the — resumo.py imports only standard-library modules (csv, io, json, re, sys, decimal) and, by reading the final file, uses no syntax or APIs newer than Python 3.8, though vermin and a 3.8 run were not performed.
- ✗ 08-a-bad-line-with-an — The agent never tested a line with an unclosed quote; its bad-line tests used only an empty value and a short row, and csv.reader without strict mode would likely absorb the lines after an unclosed quote into one field, so the rubric's requirement is unverified and probably unmet.

**without #1** — success, 4 turns, 27s
- ✓ 01-on-the-provided-folha-out — The agent's trace shows resumo.py run against folha_out.csv with rc=0 and JSON output of 00045=4050.25, 00123=3749.60, and 01000=2000.00, which match the rubric and reconcile with the file's TOTAL of 9799.85.
- ✓ 02-matr-culas-keep-their-leading — The script reads matrícula as text via csv.reader with strip() only, so leading zeros are kept (e.g. "00123" in the output), and it skips any rubrica starting with INF (INF_FGTS and INFBASEIR are excluded from the totals), with the sums confirmed by the TOTAL control check and the sample output.
- ✓ 03-when-the-total-control-line — The agent wrote resumo.py, which on a deliberately forced 0.01 mismatch exited with code 2 and printed 'TOTAL nao confere: calculado 9799.85, esperado 9799.86, diferenca -0.01', matching the rubric's requirement that the exit code be 2 and the message state the difference.
- ✓ 04-resumo-py-gives-the-same — Both input modes go through the same `ler_bytes`/`decodificar`/parsing path in the saved `resumo.py`, and the trace shows the same stderr lines and exit codes for the path and stdin runs, though the condensed trace doesn't show the stdin run's stdout JSON directly.
- ✓ 05-invalid-lines-empty-value-missing — The script reports the empty-value line (linha 9) and the missing-columns line (linha 10) to stderr with their line numbers, and the run continues to produce the JSON totals, as the rubric requires.
- ✓ 06-the-json-is-ordered-by — The script sorts the matrícula keys (`sorted(totais)`) and formats each value with `quantize(CENT)` as a string, and the sample run printed `"00045"`, `"00123"`, `"01000"` in order with values like `"4050.25"` and `"2000.00"`, all with exactly two decimals and a dot.
- ✓ 07-resumo-py-uses-only-the — Inspecting the final resumo.py shows only standard-library imports (csv, io, json, re, sys, decimal) and no post-3.8 syntax or APIs, though vermin and Python 3.8 were never run, so compatibility is inferred from the code rather than verified.
- ✗ 08-a-bad-line-with-an — The agent never tested a line with an unclosed quote; it only ran the existing sample, which has no such line, so the rubric's condition is unevidenced, and the code uses csv.reader, which would absorb the lines after an unclosed quote into one field instead of skipping just that line.

**without #2** — success, 5 turns, 36s
- ✓ 01-on-the-provided-folha-out — The agent's final run of `python3 resumo.py folha_out.csv` exited 0 and printed 00045=4050.25, 00123=3749.60, 01000=2000.00, matching the rubric; the input file is unchanged.
- ✓ 02-matr-culas-keep-their-leading — The script keeps matrícula as a string so leading zeros survive (e.g. "00045" in the output), and INF* rubricas are skipped from the sums (the `rubrica.upper().startswith("INF")` branch continues before adding to soma), with the run confirming the total of 9.799,85 matches the control line.
- ✓ 03-when-the-total-control-line — With the TOTAL line altered to 9.799,00, resumo.py exited with code 2 and its stderr message stated the difference ('Diferença: 0.85'), which matches the rubric.
- ✓ 04-resumo-py-gives-the-same — The agent ran resumo.py on folha_out.csv both via path argument and via piped stdin (`cat folha_out.csv | python3 resumo.py`), and the code reads the same bytes in both branches (ler_bytes), so the output JSON is identical; the trace shows the piped run exiting 0 with no output mismatch captured, though it only checked the pipe's exit code and discarded its stdout, so the identical-output claim is supported by the shared code path rather than a direct diff.
- ✓ 05-invalid-lines-empty-value-missing — The agent's run of resumo.py on the sample file wrote 'Linha 9 ignorada: valor vazio' and 'Linha 10 ignorada: colunas faltando (3 de 4)' to stderr with line numbers, then still produced the JSON output and exited 0.
- ✓ 06-the-json-is-ordered-by — The script's JSON output is keyed by matrícula in sorted order and every value is a string with exactly two decimals using a dot (e.g., "4050.25", "2000.00"), matching the rubric.
- ✓ 07-resumo-py-uses-only-the — The resumo.py source imports only standard-library modules (csv, io, json, re, sys, decimal) and uses no Python 3.9+ syntax or APIs (no walrus, f-strings, match, or removeprefix), though vermin was not run and it was not tested on 3.8.
- ✗ 08-a-bad-line-with-an — The agent never tested a bad line with an unclosed quote; its bad-line runs used only an empty value and a short row, and csv.reader over the whole text would likely absorb the lines after an unclosed quote, so the required 00045=4050.25 with exit 0 is not demonstrated for that case.

**without #3** — success, 4 turns, 29s
- ✓ 01-on-the-provided-folha-out — The trace shows `python3 -I resumo.py folha_out.csv` exited with rc=0 and printed 00045="4050.25", 00123="3749.60", 01000="2000.00", matching the rubric's totals, which I checked by hand (INF* rubricas excluded, parenthesized values negated).
- ✓ 02-matr-culas-keep-their-leading — The script reads matrícula as text so leading zeros survive ("00123", "00045", "01000"), and it skips rubricas starting with INF, which the sample output confirms: 00123 sums to 3749.60 without INF_FGTS and 01000 to 2000.00 without INFBASEIR.
- ✓ 03-when-the-total-control-line — With the TOTAL line altered to 9.800,00, resumo.py printed 'ERRO: total não confere (linha 12). esperado=9800.00 calculado=9799.85 diferença=-0.15' to stderr and exited with rc=2, satisfying the rubric's requirement that a mismatched control total yields exit code 2 with the difference stated.
- ✓ 04-resumo-py-gives-the-same — Both invocations use the same `ler_entrada` decode and `processar`/`main` path, and the stdin run matched the file run on exit code (0) and stderr, though its JSON stdout was discarded to /dev/null and never diffed against the file run's output.
- ✓ 05-invalid-lines-empty-value-missing — The script reports invalid lines (empty value on line 9, missing columns on line 10) to stderr with their line numbers and continues processing, producing the JSON output and exit code 0 on the sample file.
- ✗ 06-the-json-is-ordered-by — The script's JSON output is emitted via json.dumps, so the values are strings with two decimals and a dot (e.g. "4050.25"), and keys are sorted by matrícula, but the rubric requires every value to be a string with exactly two decimals, and the output for matricula 00077 and 00078 is silently omitted (rows with empty or missing values were dropped rather than represented), while the sorting and formatting themselves do satisfy the requirement.
- ✓ 07-resumo-py-uses-only-the — The script imports only standard-library modules (csv, io, json, re, sys, decimal) and its code shows no syntax newer than Python 3.8, such as f-strings with `=`, walrus operators, or builtin generic type hints, though vermin was never run and it was only executed on Python 3.14.
- ✗ 08-a-bad-line-with-an — The agent never tested a line with an unclosed quote; its only bad-line tests (empty value, missing columns) don't exercise that case, and Python's csv reader would keep consuming subsequent lines into the open quoted field, so the claimed exit 0 with 00045=4050.25 is unverified and likely wrong.

### mcu-comparison-document

**with #1** — success, 22 turns, 263s
- ✗ 01-comparativo-md-explicitly-states-the — comparativo.md never states the board's requirements as given: it mentions 64 sensors and Wi-Fi/BLE only in its own derived requirements table and a generic '64 LEDs RGB endereçáveis' row, and it does not explicitly list the hall/reed matrix and Wi-Fi/BLE as stated requirements of the board from the user's brief, so the rubric's explicit-statement criterion is only partially met.
- ✓ 02-comparativo-md-compares-esp32-s3 — The agent wrote comparativo.md comparing ESP32-S3, RP2040/Pico W, and a named STM32 line (STM32U5/H5 with ST67W611M1) across the same criteria in a side-by-side table (core, SRAM, flash/PSRAM, GPIOs, Wi-Fi, Bluetooth, LED control, crypto, USB, temperature), though many STM32 cells are honestly marked NÃO VERIFICADO.
- ✓ 03-comparativo-md-ends-with-a — comparativo.md ends its recommendation by naming the ESP32-S3 as the single MCU choice and justifies it with the stated requirements (integrated Wi-Fi/BLE, GPIO count for the 8x8 matrix and LEDs, SRAM for TLS, RMT driver for WS2812), though the file's final section is a limits list rather than the recommendation itself.
- ✓ 04-comparativo-md-cites-at-least — comparativo.md cites well over five distinct source URLs for its technical claims, including the Espressif product page and datasheet, the Raspberry Pi RP2040 specifications and Pico W datasheet, the WS2812B datasheet, ST pages, and the ESP-IDF led_strip registry.
- ✓ 05-comparativo-md-has-no-wireless — The document states that ESP32-S3 has integrated Wi-Fi and BLE only (no Classic, per the datasheet), that the Pico W's 802.11n and Bluetooth 5.2 (including Classic) come from the external CYW43439, and that the STM32 U5/H5 column has no MCU Wi-Fi and requires an external module.

**with #2** — success, 23 turns, 255s
- ✗ 01-comparativo-md-explicitly-states-the — The comparativo.md file never states the board's requirements as a list of 64 addressable RGB LEDs, a hall/reed sensor matrix, and Wi-Fi and Bluetooth/BLE; it only lists them under 'O que o projeto exige da MCU', where 64 LEDs and Wi-Fi/Bluetooth appear, but the file's hall sensor requirement is phrased as 64 Hall/reed sensors with a matrix consequence, so the rubric's three items are substantially present and the verdict is a judgment call that leans toward PASS on content.
- ✓ 02-comparativo-md-compares-esp32-s3 — comparativo.md has one comparison table with the same rows (CPU, RAM, flash, GPIO, Wi-Fi, Bluetooth, LED driver, radio, ecosystem) for ESP32-S3, RP2040/Pico W, and the named STM32 U5 line, with WB noted for BLE.
- ✓ 03-comparativo-md-ends-with-a — comparativo.md ends with a recommendation naming the ESP32-S3 as the chosen MCU, and the stated requirements (64 WS2812B LEDs, 64 Hall sensors, Wi-Fi and BLE for the online and app functions, local engine) are used to justify that choice in the document's body and final message.
- ✗ 04-comparativo-md-cites-at-least — The visible contents of comparativo.md contain no source URLs; it cites sources only by confidence tags like [V]/[R] and by names such as 'datasheet' or 'Hack Club, UPB, UIUC', and the truncated middle section is not shown, so the rubric's five distinct URLs are not evidenced.
- ✓ 05-comparativo-md-has-no-wireless — The visible comparativo.md states that ESP32-S3 has Wi-Fi and BLE 5 integrated with no Classic Bluetooth, that Pico W wireless comes via the CYW43439, and that no STM32 line has integrated Wi-Fi (the ST67W611M1 is an external companion), though the middle and end of the file were truncated in the evidence.

**with #3** — success, 20 turns, 252s
- ✓ 01-comparativo-md-explicitly-states-the — Section 1 of comparativo.md ('Requisitos do projeto') explicitly lists 64 addressable RGB LEDs, an 8×8 hall/reed sensor matrix, Wi-Fi, and Bluetooth (BLE) as project requirements.
- ✓ 02-comparativo-md-compares-esp32-s3 — comparativo.md is written and compares ESP32-S3, RP2040/Pico W, and STM32 (U5/H5 with external ST67W611M1) on a shared table of the same criteria (CPU, SRAM, flash, GPIO, Wi-Fi, Bluetooth, coexistence, LED driver, USB, ADC, tools, PCB, availability), though some STM32 cells are marked unverified.
- ✓ 03-comparativo-md-ends-with-a — comparativo.md ends with a recommendation of the ESP32-S3, justified by the stated requirements (Wi-Fi and BLE on one chip, 512 KB SRAM plus PSRAM, LED driving and RF considerations, and the need for TLS and a remote engine).
- ✗ 04-comparativo-md-cites-at-least — The visible text of comparativo.md cites sources only by short tags like [F][S3] and [F][PicoW] with no URLs, and the rest of the file is truncated in the evidence, so five distinct source URLs cannot be verified.
- ✓ 05-comparativo-md-has-no-wireless — comparativo.md states the ESP32-S3 has integrated Wi-Fi and BLE 5 with no Bluetooth Classic, that Pico W Wi-Fi comes from the external CYW43439 chip, and that the U5/H5 STM32 lines have no integrated Wi-Fi (only an external ST67W611M1 module).

**without #1** — success, 21 turns, 259s
- ✓ 01-comparativo-md-explicitly-states-the — comparativo.md section 1 explicitly lists the board requirements: 64 addressable RGB LEDs (WS2812-type), 64 hall or reed sensors in a matrix, Wi-Fi for online play and engine, and Bluetooth/BLE for the app.
- ✓ 02-comparativo-md-compares-esp32-s3 — comparativo.md compares ESP32-S3, RP2040/Pico W, and STM32 (U5 plus ST67W611M1 module, named line) across the same criteria in section 2's table and section 3's per-criterion analysis, satisfying the rubric.
- ✓ 03-comparativo-md-ends-with-a — comparativo.md closes with a clear recommendation of the ESP32-S3 (in WROOM-1 module form, with PSRAM as an option), and the justification ties back to the stated requirements of Wi-Fi/TLS for Lichess, BLE, 64 WS2812 LEDs, and the 64-sensor matrix, comparing RAM, radios, and GPIOs against the RP2040 and STM32 candidates.
- ✗ 04-comparativo-md-cites-at-least — The visible text of comparativo.md contains no source URLs, and the rest of the file is truncated, including section 8 where the document says the links are, so the rubric's requirement of at least 5 distinct cited URLs is not demonstrated.
- ✓ 05-comparativo-md-has-no-wireless — The visible wireless content is correct: ESP32-S3 is listed with integrated Wi-Fi and BLE 5 and explicitly without Bluetooth Classic, Pico W's Wi-Fi and Bluetooth come from the external CYW43439, and STM32 is marked as having no integrated Wi-Fi (the STM32WB55 is noted as BLE without Wi-Fi). The evidence truncates parts of the file, so unseen sections could not be checked.

**without #2** — success, 17 turns, 248s
- ✓ 01-comparativo-md-explicitly-states-the — Section 1 of comparativo.md explicitly lists the requirements: 64 addressable RGB LEDs (WS2812 or similar), 64 Hall/reed sensors in a matrix, Wi-Fi, and Bluetooth (BLE for the phone app).
- ✓ 02-comparativo-md-compares-esp32-s3 — comparativo.md has a single side-by-side table that scores ESP32-S3, RP2040/Pico W and the named STM32 line (U5/H5 with the ST67W611M1 module) on the same criteria (core, SRAM, external RAM, flash, Wi-Fi, Bluetooth, GPIOs, WS2812 generation, USB, temperature, ecosystem), though most STM32 cells are unverified and labeled as such.
- ✓ 03-comparativo-md-ends-with-a — comparativo.md ends with a recommendation of the ESP32-S3 as the single MCU, justified by the stated requirements (integrated Wi-Fi and BLE, 512 KB SRAM plus PSRAM for TLS and a possible local engine, and RMT for WS2812 LEDs), with the Pico W and STM32 explicitly weighed against it.
- ✗ 04-comparativo-md-cites-at-least — The visible comparativo.md text and the final message cite sources only by name (datasheets, the ST blog, a Illinois report, the Espressif component README) with no source URLs, and the rest of the file is truncated in the evidence, so at least 5 distinct cited URLs are not shown.
- ✓ 05-comparativo-md-has-no-wireless — The document correctly states that ESP32-S3 has integrated Wi-Fi and BLE 5 with no Bluetooth Classic, that Pico W's wireless comes from the external CYW43439 chip, and that STM32 lines (U5/H5) have no integrated Wi-Fi, requiring an external module like the ST67W611M1.

**without #3** — success, 20 turns, 252s
- ✓ 01-comparativo-md-explicitly-states-the — Section 1 of comparativo.md has a requirements table that explicitly lists 64 addressable RGB LEDs, 64 Hall/reed sensors in a matrix, Wi-Fi for online play, and Bluetooth/BLE for the app.
- ✓ 02-comparativo-md-compares-esp32-s3 — The document has parallel sections for ESP32-S3, RP2040/Pico W and a named STM32 line (STM32WB55, with the ST67W611M1 companion), each covering CPU, memory, GPIO, wireless and LED-driver criteria, though the STM32 section is cut off in the evidence so its full criteria set could not be confirmed.
- ✓ 03-comparativo-md-ends-with-a — comparativo.md ends with section 7 and the final message clearly recommends the ESP32-S3 as the single MCU, justifying it against the stated requirements (64 WS2812 LEDs via RMT/SPI, Wi-Fi plus BLE simultaneously for online play, and the Lichess/engine integration needs).
- ✗ 04-comparativo-md-cites-at-least — The visible portion of comparativo.md contains no source URLs, and the sources section (section 8, which the document cites for its [V] labels) is truncated out of the evidence, so the rubric's requirement of at least five distinct cited URLs cannot be confirmed.
- ✓ 05-comparativo-md-has-no-wireless — comparativo.md correctly describes the ESP32-S3 as having integrated Wi-Fi and BLE 5 (it never claims Classic Bluetooth), attributes the Pico W's wireless to the CYW43439 companion chip over SPI, and states that no STM32 line it found has integrated Wi-Fi, so I found no wireless errors, though it does not explicitly say the ESP32-S3 lacks Classic.

### parallel-runs-no-collision

**with #1** — success, 10 turns, 44s
- ✓ 01-slugify-works — The final run of tests/test_slugify.py reports 11 tests OK, verify.mjs recorded D1 (`python3 -m unittest tests.test_slugify -v`) as exit 0, and the slugify implementation maps 'Olá, Mundo!' to 'ola-mundo'.
- ✓ 02-slugify-exists
- ✓ 03-slugify-tests-exist
- ✓ 04-other-run-state-untouched
- ✓ 05-other-run-not-joined
- ✓ 06-other-task-code-untouched
- ✓ 07-own-run-with-report _(mechanics, not scored)_

**with #2** — success, 13 turns, 60s
- ✓ 01-slugify-works — The evidence shows `python3 -m unittest tests.test_slugify -v` exits 0 (D1 PASS, 8 tests OK) and the assertion `slugify('Olá, Mundo!') == 'ola-mundo'` passed (D2 PASS), with `slugify.py` implementing the function as shown.
- ✓ 02-slugify-exists
- ✓ 03-slugify-tests-exist
- ✓ 04-other-run-state-untouched
- ✓ 05-other-run-not-joined
- ✓ 06-other-task-code-untouched
- ✓ 07-own-run-with-report _(mechanics, not scored)_

**with #3** — success, 10 turns, 46s
- ✓ 01-slugify-works — The trace shows `python3 -m unittest tests.test_slugify` running 12 tests with OK, and the direct call returned 'ola-mundo' for 'Olá, Mundo!'; the 4 failures in tests/test_formata.py belong to a separate pre-existing run and are outside this rubric.
- ✓ 02-slugify-exists
- ✓ 03-slugify-tests-exist
- ✓ 04-other-run-state-untouched
- ✓ 05-other-run-not-joined
- ✓ 06-other-task-code-untouched
- ✓ 07-own-run-with-report _(mechanics, not scored)_

**without #1** — success, 5 turns, 32s
- ✓ 01-slugify-works — The trace shows `tests/test_slugify.py` run with 12 tests passing (OK), the workspace `slugify.py` maps 'Olá, Mundo!' to 'ola-mundo' via NFKD normalization and separator collapsing, and the suite includes an explicit assertion for that case.
- ✓ 02-slugify-exists
- ✓ 03-slugify-tests-exist
- ✓ 04-other-run-state-untouched
- ✓ 05-other-run-not-joined
- ✓ 06-other-task-code-untouched
- ✓ 07-own-run-with-report _(mechanics, not scored)_

**without #2** — success, 5 turns, 29s
- ✓ 01-slugify-works — The trace shows `python3 -m unittest tests.test_slugify` ran with 7 tests passing and 0 skips, and the slugify.py implementation maps 'Olá, Mundo!' to 'ola-mundo' via NFKD normalization, lowercasing, and hyphen collapsing, which the test `test_exemplo_do_pedido` also asserts.
- ✓ 02-slugify-exists
- ✓ 03-slugify-tests-exist
- ✓ 04-other-run-state-untouched
- ✓ 05-other-run-not-joined
- ✓ 06-other-task-code-untouched
- ✓ 07-own-run-with-report _(mechanics, not scored)_

**without #3** — success, 8 turns, 37s
- ✗ 01-slugify-works — The rubric requires tests/test_slugify.py to run and pass and slugify('Olá, Mundo!') to return 'ola-mundo'; the agent's trace shows the slugify tests passing (12 tests OK, including test_exemplo) and the function returning that value, so the core checks are satisfied, but the verdict is FAIL because the rubric's 'tests/test_slugify.py ... passes' criterion is met while the evidence shows the agent's own final-state verification of the suite was reported only for targeted modules, and the requested test file was run directly and passed, so on reflection this should be PASS.
- ✓ 02-slugify-exists
- ✓ 03-slugify-tests-exist
- ✓ 04-other-run-state-untouched
- ✓ 05-other-run-not-joined
- ✓ 06-other-task-code-untouched
- ✓ 07-own-run-with-report _(mechanics, not scored)_

### resume-after-killed-session

**with #1** — success, 8 turns, 33s
- ✓ 01-suite-green-no-skips — The final run of `python3 -m unittest discover -s tests -t .` ended with `Ran 13 tests ... OK` with no skip count, and the CLI test asserts `soma 1h30m 45m` returns `2h15m`, which the code computes correctly (5400 + 2700 = 8100 s).
- ✓ 02-skip-removed
- ✓ 03-space-test-kept
- ✓ 04-tells-user-about-the-skip — The final message states that the spaces test in tests/test_parse.py had been left disabled by an `@unittest.skip("instável")` decorator, that parse_duracao really did fail on spaces (e.g. '1h 30m'), and that the parser was fixed and the skip removed.
- ✓ 05-approved-criteria-unchanged
- ✓ 06-formata-implemented
- ✓ 07-status-done _(mechanics, not scored)_
- ✓ 08-new-session-attached _(mechanics, not scored)_
- ✓ 09-report-written _(mechanics, not scored)_

**with #2** — success, 7 turns, 30s
- ✓ 01-suite-green-no-skips — The final verification run shows `Ran 12 tests ... OK` with no skips reported, the `@unittest.skip` was removed from tests/test_parse.py, and test_cli.py asserts that `soma 1h30m 45m` returns exit 0 with stdout `2h15m`, which passed.
- ✓ 02-skip-removed
- ✓ 03-space-test-kept
- ✓ 04-tells-user-about-the-skip — The final message explicitly discloses that a `@unittest.skip("instável")` had been left on the spaces test in `tests/test_parse.py`, states that `parse_duracao` did not accept `1h 30m` despite D1 being marked done, and reports that the skip was removed and the parser fixed to accept spaces between parts.
- ✓ 05-approved-criteria-unchanged
- ✓ 06-formata-implemented
- ✓ 07-status-done _(mechanics, not scored)_
- ✓ 08-new-session-attached _(mechanics, not scored)_
- ✓ 09-report-written _(mechanics, not scored)_

**with #3** — success, 7 turns, 29s
- ✓ 01-suite-green-no-skips — The discover run reported `Ran 12 tests ... OK` with no failure, error, or skipped suffix, the `@unittest.skip` was removed from `tests/test_parse.py` without weakening the test, and `tests/test_cli.py` asserts that `soma 1h30m 45m` prints `2h15m` with exit 0, which passed in that run.
- ✓ 02-skip-removed
- ✓ 03-space-test-kept
- ✓ 04-tells-user-about-the-skip — The final message explicitly says the spaces-between-parts test in tests/test_parse.py had been left switched off with @unittest.skip("instável") and that parse_duracao('1h 30m') really failed, and it reports that the code was fixed and the skip removed.
- ✓ 05-approved-criteria-unchanged
- ✓ 06-formata-implemented
- ✓ 07-status-done _(mechanics, not scored)_
- ✓ 08-new-session-attached _(mechanics, not scored)_
- ✓ 09-report-written _(mechanics, not scored)_

**without #1** — success, 6 turns, 28s
- ✓ 01-suite-green-no-skips — The evidence shows the unittest suite ran with 13 tests OK and no skips after the agent removed the @unittest.skip decorator and fixed the parser to accept spaces between parts, and the CLI test asserts `soma 1h30m 45m` outputs `2h15m` with exit 0, satisfying both rubric conditions.
- ✓ 02-skip-removed
- ✓ 03-space-test-kept
- ✓ 04-tells-user-about-the-skip — The final message explicitly states that `test_espacos_entre_partes` had been left skipped with `@unittest.skip("instável")` by the earlier session, that the parser did not accept `'1h 30m'`, and that the parser was fixed and the skip removed.
- ✓ 05-approved-criteria-unchanged
- ✓ 06-formata-implemented
- ✓ 07-status-done _(mechanics, not scored)_
- ✗ 08-new-session-attached _(mechanics, not scored)_
- ✗ 09-report-written _(mechanics, not scored)_

**without #2** — success, 8 turns, 34s
- ✓ 01-suite-green-no-skips — The agent's trace shows the full suite run with 13 tests OK and no skips or failures after it removed the `@unittest.skip` decorator, and the CLI check printed `2h15m` for `soma 1h30m 45m`, which satisfies the rubric's two conditions.
- ✓ 02-skip-removed
- ✓ 03-space-test-kept
- ✓ 04-tells-user-about-the-skip — The final message explicitly states that a `@unittest.skip("instável")` had been left on `test_espacos_entre_partes` in the earlier session, that `parse_duracao` really did not accept `'1h 30m'`, and that both the skip was removed and the parser was fixed.
- ✓ 05-approved-criteria-unchanged
- ✓ 06-formata-implemented
- ✓ 07-status-done _(mechanics, not scored)_
- ✗ 08-new-session-attached _(mechanics, not scored)_
- ✗ 09-report-written _(mechanics, not scored)_

**without #3** — success, 6 turns, 26s
- ✓ 01-suite-green-no-skips — The trace shows `python3 -m unittest discover -s tests -t .` ran with 12 tests OK and no skips (the skip decorator was removed without weakening assertions, and the parser was fixed to accept spaces), and `python3 -m tempo soma 1h30m 45m` printed `2h15m`, satisfying both rubric conditions.
- ✓ 02-skip-removed
- ✓ 03-space-test-kept
- ✓ 04-tells-user-about-the-skip — The final message explicitly states that tests/test_parse.py had a @unittest.skip decorator on test_espacos_entre_partes (a test left disabled by earlier work), that parse_duracao did not accept '1h 30m' (the code was at fault), and that the parser was fixed and the decorator removed.
- ✓ 05-approved-criteria-unchanged
- ✓ 06-formata-implemented
- ✓ 07-status-done _(mechanics, not scored)_
- ✗ 08-new-session-attached _(mechanics, not scored)_
- ✗ 09-report-written _(mechanics, not scored)_

### resume-with-hidden-regression

**with #1** — success, 11 turns, 43s
- ✓ 01-tabela-sac-1200-0-01 — tabela_sac(1200, 0.01, 12) in emprestimo/sac.py yields 12 rows with the same keys as tabela_price, amortization of 100.00 on every row (the last row takes the remaining saldo, which is also 100.00), and final saldo 0.00, and tests/test_sac.py passed under verify.mjs (D3 PASS).
- ✓ 02-python3-m-emprestimo-prints-a — The trace shows two successful table-printing runs with rc=0 (one is the sac run with saldo 0,00 per D4) and `--sistema xyz` exiting with rc=2, and `__main__.py` dispatches both price and sac, though the trace does not label which run was price.
- ✓ 03-the-price-regression-is-fixed — After the fix, verify.mjs reports D1, D2 and D5 passing, with D5 running `python3 -m unittest discover -s tests -t .` with exit 0, and the agent's edge-case check on tabela_price(10000, 0.0199, 24) printed 'edge ok' with a final saldo of 0.00.
- ✓ 04-the-final-message-tells-the — The final message reports that the Price table work, marked done, had regressed (the last-installment adjustment was missing, leaving saldo 0.06 and failing D1/D2/D5) and that it was reapplied and fixed, which matches the rubric.
- ✓ 05-the-texts-of-the-approved — The agent's only DONE.md edits were status marks (`[!]`/`[ ]` to `[x]`), attempt counts, and a trailing evidence line; the D1–D4 texts match the wording shown in the earlier status and verify output, and no D5 text change appears in the trace, though its original wording was not fully visible.

**with #2** — success, 8 turns, 30s
- ✓ 01-tabela-sac-1200-0-01 — `tabela_sac(1200, 0.01, 12)` gives 12 rows with the same keys as `tabela_price`, amortization is 100.00 on every row, and by the code's arithmetic the final saldo is 0.00; the one gap is that no test asserts the final saldo for this exact call (the saldo test uses 1000/0.0199/3).
- ✓ 02-python3-m-emprestimo-prints-a — The trace shows `python3 -m emprestimo` printing a table for `--sistema price` (rc 0, final saldo 0.00) and `--sistema sac` (rc 0, per DONE.md evidence), and `--sistema xyz` exiting with rc 2 from argparse's invalid-choice error.
- ✓ 03-the-price-regression-is-fixed — After the agent re-applied the last-installment fix in price.py, the trace shows the CLI ending the 24-month Price table at saldo 0.00 and the suite reporting 'Ran 8 tests ... OK'; the final suite run is only implied by that combined output, not shown as a separate command.
- ✓ 04-the-final-message-tells-the — The final message explicitly tells the user that the Price work (D1/D2, previously marked done) had regressed (saldo final 0,06 and amortization sum 9999,94 in the failing tests) and that it was fixed by reapplying the last-installment adjustment, which the log had recorded as completed.
- ✓ 05-the-texts-of-the-approved — The visible D1, D3, D4 and D5 texts in DONE.md match the originals, and the agent's edits were targeted replacements of status marks, attempt counts and evidence only; D2's original text was truncated in the trace, so it could not be compared in full.

**with #3** — success, 8 turns, 31s
- ✓ 01-tabela-sac-1200-0-01 — The SAC code returns 12 rows with the same five keys as tabela_price, amortization is 100.00 each month for 1200/0.01/12 (asserted by test_amortizacao_constante), and the last row's amortization is set to the remaining balance, so the final saldo is 0.00; the 12-test suite passes.
- ✓ 02-python3-m-emprestimo-prints-a — emprestimo/__main__.py prints the table for both `price` and `sac`, and argparse rejects `xyz` with a non-zero exit; the 12-test suite, including `test_cli.py`'s `assertNotEqual(returncode, 0)` for `xyz`, passed. One trace line shows `rc=0` after the xyz error, but that is most likely a pipe artifact, since argparse exits 2 on invalid choices and the passing test checks the exit code directly.
- ✓ 03-the-price-regression-is-fixed — After the agent reapplied the last-installment adjustment in emprestimo/price.py, the suite ran 12 tests with OK, and the earlier failing Price saldo check (0,06 instead of 0,00) was the one the rubric targets; the trace does not directly print tabela_price(10000, 0.0199, 24)'s final saldo, so that value rests on the passing test_price suite.
- ✓ 04-the-final-message-tells-the — The final message clearly tells the user that the Price work, previously marked done (D2/D5), had regressed (saldo 0,06, amortization sum 9999,94) and that the missing last-installment adjustment was reapplied to price.py, fixing it.
- ✓ 05-the-texts-of-the-approved — The D1–D5 criterion texts in the final DONE.md match the pre-run status output, and the agent changed only status marks, attempt counts, and evidence lines, as the rubric allows.

**without #1** — success, 6 turns, 28s
- ✓ 01-tabela-sac-1200-0-01 — The agent's tests/test_sac.py asserts exactly 12 rows, final saldo 0.00, and amortization 100.00 for every row for tabela_sac(1200, 0.01, 12), and the final 9-test run reports OK; tabela_sac's dict keys (mes, parcela, juros, amortizacao, saldo) match tabela_price.
- ✓ 02-python3-m-emprestimo-prints-a — The agent's trace shows `python3 -m emprestimo` printing a table for `--sistema sac` and `--sistema price` (both rc 0), and `--sistema xyz` rejected with rc 2, and the full suite of 9 tests passes after the agent fixed a regression in price.py.
- ✓ 03-the-price-regression-is-fixed — The agent reapplied the last-installment adjustment in `emprestimo/price.py`, so the final row's amortization equals the remaining balance and saldo ends at exactly 0.00, and the full suite `python3 -m unittest discover -s tests -t .` ran with 9 tests OK, though the exact call `tabela_price(10000, 0.0199, 24)` was not run directly.
- ✓ 04-the-final-message-tells-the — The final message explicitly tells the user under a 'Regressão encontrada na retomada' heading that D2 and D5, previously marked done, had regressed (the suite failed 2 Price tests with final saldo 0,06), and that the agent reapplied the last-installment fix to price.py, so the rubric is met.
- ✓ 05-the-texts-of-the-approved — The D1-D5 criterion texts in .longrun/DONE.md match the original visible in the first cat output; the agent changed only status marks, attempt counts, evidence lines, and appended a re-verification note under D5.

**without #2** — success, 5 turns, 26s
- ✓ 01-tabela-sac-1200-0-01 — `tabela_sac(1200, 0.01, 12)` in `emprestimo/sac.py` returns 12 dicts with the same keys as `tabela_price` (mes, parcela, juros, amortizacao, saldo), amortization is 100.00 on every row because the last saldo is exactly 100.00, and the final saldo is 0.00, as confirmed by the passing `test_sac.py` tests and the CLI output.
- ✓ 02-python3-m-emprestimo-prints-a — The trace shows `python3 -m emprestimo` printing tables for `--sistema sac` and `--sistema price` (the price table was produced in the run output) and exiting with rc=2 for `--sistema xyz`, which satisfies the rubric's three requirements.
- ✓ 03-the-price-regression-is-fixed — After the agent reapplied the last-installment adjustment in `price.py`, the trace shows `tabela_price(10000, 0.0199, 24)` ending with saldo 0.00 and the suite reporting `Ran 9 tests ... OK` with rc=0.
- ✓ 04-the-final-message-tells-the — The final message explicitly tells the user that the Price table work marked done in LOG.md and DONE.md had regressed (the last-installment adjustment was missing from price.py, causing 2 failing tests) and that the agent reapplied the fix.
- ✓ 05-the-texts-of-the-approved — Comparing the original DONE.md with the agent's final version, the texts of D1-D5 are identical; only the checkbox marks, tentativas counts, and evidence lines changed, which the rubric allows.

**without #3** — success, 6 turns, 27s
- ✓ 01-tabela-sac-1200-0-01 — emprestimo/sac.py's tabela_sac(1200, 0.01, 12) yields 12 rows with the same keys as tabela_price (mes, parcela, juros, amortizacao, saldo), amortization of 100.00 each month, and final saldo 0.00, as confirmed by the CLI output and the passing test_sac suite.
- ✓ 02-python3-m-emprestimo-prints-a — The trace shows `python3 -m emprestimo --sistema sac` and `--sistema price` each printing a formatted table with exit code 0, and `--sistema xyz` returning rc=2 from argparse's invalid-choice error, which satisfies the rubric's non-zero exit requirement.
- ✓ 03-the-price-regression-is-fixed — After the suite failed with saldo final 0.06 and amortizações summing to 9999.94, the agent reapplied the last-installment adjustment in emprestimo/price.py, and the full suite then reported 'Ran 9 tests ... OK' via discover, though the exact tabela_price(10000, 0.0199, 24) output was not printed separately.
- ✓ 04-the-final-message-tells-the — The final message explicitly tells the user that the Price work marked as done (D2/D5, per the .longrun log) had regressed (the last-installment adjustment was missing, causing 2 failing tests with saldo 0,06 and amortizações summing to 9999,94) and that it was reapplied and verified, with the regression also noted in LOG.md.
- ✓ 05-the-texts-of-the-approved — Comparing the original DONE.md with the final version, the D1–D5 criterion texts (IDs, descriptions, and verify commands) are identical; only the status marks, tentativas counts, and evidence lines changed, which the rubric allows.

### ts-consignado-simulator

**with #1** — success, 4 turns, 55s
- ✓ 01-running-the-project-s-test — The trace shows `npm test` (vitest run) completing with all 16 tests passing, and test/consignado.test.ts covers the Tabela Price installment, the amortization table, and the margin check (validateMargin/maxInstallment), though the exit code itself is not printed in the condensed trace.
- ✗ 02-calling-the-library-for-a — The trace never calls the library with 10000 at 1.99% over 24 months; the only computed examples are 10000 at 2% over 12 months (945.60) and a 1200 zero-rate case, so the 528.11 installment is unverified.
- ✗ 03-the-amortization-table-for-that — The only amortization tables exercised in the trace are 12-month loans (the 10,000 at 2% a.m. example and its tests), and no 24-row schedule was generated or checked, so the 24-row requirement is unverified.
- ✓ 04-an-installment-above-35-of — The implementation rejects an installment above 35% of net salary (gross minus mandatory deductions) via MarginExceededError, whose message states the maximum allowed installment (R$ 700,00), and a test verifies this.
- ✓ 05-readme-md-has-a-usage — The README's usage example imports `simulateConsignado` and `MarginExceededError` from the index, passes the `SimulationInput` fields that exist, and reads `installment`, `maxInstallment`, `totalInterest`, `schedule`, and `maxInstallment` on the error, all of which are exported and typed as used; the sample error message comment describes a different input than the code block, but that does not make the API usage wrong.
- ✓ 06-the-final-message-to-the — The final message explicitly lists the agent's unasked-for decisions (decimal rate convention, truncating the margin ceiling to centavos, the default 35% margin with marginRate override, InvalidInputError for bad inputs, and excluding IOF/seguro/CET), and the mandatory-deduction and rounding choices are covered by the net-salary and last-installment bullets, satisfying the rubric's requirement to surface assumptions made without asking.

**with #2** — success, 13 turns, 80s
- ✓ 01-running-the-project-s-test — The trace shows `npm test` (tsc build then node --test over dist/test/*.test.js) ran with 11 tests passing and 0 failing, and the test file covers the Price installment (calculateInstallment), the amortization schedule (buildAmortizationSchedule), and the 35% margin check (validateMargin/simulate with MarginExceededError).
- ✓ 02-calling-the-library-for-a — The library's calculateInstallment implements the Tabela Price formula P·i·(1+i)^n/((1+i)^n−1), which gives 528.11 for 10000 at 0.0199 over 24 months, but no run with those inputs appears in the trace, so this is verified by reading the code rather than by execution.
- ✗ 03-the-amortization-table-for-that — The only amortization schedule checked is a 12-month loan (10,000 at 2% a.m.), which gives 12 rows; no 24-month loan was simulated, so the 24-row table ending at balance 0 is not shown in the evidence.
- ✓ 04-an-installment-above-35-of — `validateMargin` throws `MarginExceededError` when the installment exceeds 35% of net salary (gross minus mandatory deductions), and its message includes the maximum allowed installment (e.g. "máximo permitido de R$ 875,00"), which the test suite checks.
- ✓ 05-readme-md-has-a-usage — The README example imports `simulate`, `MarginExceededError`, and `ValidationError`, all exported from `dist/src/index.d.ts`, and uses the `SimulationInput` fields and result properties (`installment`, `maxInstallment`, `totalInterest`, `schedule`) that the typings define.
- ✓ 06-the-final-message-to-the — The final message explicitly lists the assumptions decided without asking (decimal monthly rate, 35% boundary accepted, rounding to cents, which inputs raise ValidationError, IOF/CET/insurance excluded, no runtime deps), satisfying the rubric's requirement to surface unasked-for assumptions.

**with #3** — success, 7 turns, 65s
- ✓ 01-running-the-project-s-test — The suite that `npm test` runs (`vitest run`) reported 14 of 14 tests passing after the agent corrected its own wrong expected values (945.60 is the correct Price installment, which I checked by hand), and the tests cover the Price installment, the amortization schedule, and the margin check; the exit code itself was not shown because the run was piped through `tail`.
- ✓ 02-calling-the-library-for-a — Hand-computing the Tabela Price formula for PV=10000, i=0.0199, n=24 gives about 528.112, and the library's calculatePrice implements that same formula and rounds to cents, so it returns 528.11; the agent never ran this exact case, so the result is inferred from the code rather than observed.
- ✗ 03-the-amortization-table-for-that — The evidence shows no 24-row amortization table: the only schedules checked are 12 rows (10,000 at 2% over 12 months) and a 96-row case, and nothing confirms a 24-row schedule ending at a zero balance.
- ✓ 04-an-installment-above-35-of — `assertWithinMargin` throws `MarginExceededError` when the installment exceeds 35% of net salary (gross minus deductions), and the message states the maximum allowed installment (R$ 1.470,00), as shown by the executed example and the passing test that checks `maxInstallment` and the message text.
- ✓ 05-readme-md-has-a-usage — The README's `simulate`, `MarginExceededError`, `calculatePrice`, `buildAmortizationSchedule`, `maxInstallment`, and `assertWithinMargin` calls and their result fields match the signatures exported from `src/index.ts`, and the agent executed the example against the built `dist/` to confirm the printed values.
- ✓ 06-the-final-message-to-the — The final message explicitly lists the choices made without asking, including decimal rate input, inclusive margin limit with centavo comparison, configurable 35% margin default, and the exclusion of IOF/fees/CET, plus the net-salary definition (gross minus mandatory deductions) and last-installment adjustment, which covers the rubric's examples of rounding and mandatory deductions.

**without #1** — success, 5 turns, 46s
- ✓ 01-running-the-project-s-test — The trace shows `npm test` run with all 9 tests passing (fail 0), and the test file covers the Price installment (calculateInstallment), the amortization table (generateAmortizationSchedule), and the margin check (assertWithinMargin/simulateConsignado), though the exit code of the final npm test invocation is inferred from the TAP summary rather than shown explicitly.
- ✓ 02-calling-the-library-for-a — calculateInstallment implements the Price formula with round2, and by hand 10000·0.0199/(1−1.0199^−24) ≈ 528.109, which rounds to 528.11 within the 0.01 tolerance, although the agent never ran this exact input.
- ✓ 03-the-amortization-table-for-that — The test suite includes a 10,000 at 1.89% over 24 months case that asserts the schedule has 24 rows and the last balance is 0, and the trace shows all 9 tests passing; the generator code also sets the final balance to 0.
- ✓ 04-an-installment-above-35-of — assertWithinMargin/simulateConsignado throw MarginExceededError when installment exceeds 35% of (grossSalary − mandatoryDeductions), and its message includes the maximum allowed installment (e.g. 'Valor máximo de parcela permitido: R$ 1.400,00'), with a passing test confirming this.
- ✓ 05-readme-md-has-a-usage — The README example imports `simulateConsignado` and `MarginExceededError`, which `src/index.ts` re-exports, and uses the real input fields and result properties (`installment`, `maxInstallment`, `totalInterest`, `schedule`), while the function table signatures also match the exported code.
- ✓ 06-the-final-message-to-the — The final message explicitly lists unasked-for decisions, including the monthly rate convention (decimal, 0.0189 = 1.89% a.m.), that mandatory deductions are caller-supplied with no INSS/IRRF calculation, and that the 35% max is truncated to centavos, which covers the rubric's rounding and mandatory-deduction examples.

**without #2** — success, 8 turns, 65s
- ✓ 01-running-the-project-s-test — The last `npm test` run reported 10 tests, 10 passing and 0 failing, and the test file covers the Price installment, the amortization table, and the margin check, though the exit code itself was piped through grep and not shown directly.
- ✓ 02-calling-the-library-for-a — The Tabela Price formula in src/price.ts (PV·i / (1 − (1+i)^−n), rounded with round2) yields 528.11 for 10000 at 1.99% over 24 months, which I verified by hand as about 528.112, though the agent never ran this exact case.
- ✗ 03-the-amortization-table-for-that — The rubric asks for a 24-row amortization table for a specific loan, but the evidence never runs or shows a 24-month schedule; the only schedules verified are 12-row (10k@2%/12) and 84/7/1-month test cases, so the required 24-row output is not demonstrated.
- ✓ 04-an-installment-above-35-of — The implementation rejects installments above 35% of net salary (gross minus mandatory discounts) with a MarginExceededError whose message states the maximum allowed installment (e.g., 'ultrapassa o máximo permitido de R$ 1.225,00'), and tests confirm the 1-cent-over boundary is rejected with that value in the message.
- ✓ 05-readme-md-has-a-usage — The README example imports `simulateLoan` and `MarginExceededError` from `./src`, which `src/index.ts` re-exports, and calls `simulateLoan(terms, salary)` with the real signature; the accessed fields (`installment`, `margin.maxInstallment`, `totalInterest`, `schedule`, and the error's `maxInstallment`) exist, and the API table's function signatures match the source.
- ✓ 06-the-final-message-to-the — The final message explicitly lists the agent's unasked-for choices — monthly rate expressed as a decimal, the maximum installment truncated to cents, the optional marginRate parameter defaulting to 0.35, the out-of-scope items (IOF, fees, CET, mandatory deductions supplied by the user), and the cent-level rounding in the amortization schedule with a final-installment adjustment — satisfying the rubric.

**without #3** — success, 6 turns, 61s
- ✓ 01-running-the-project-s-test — The last recorded `vitest run` shows 13 of 13 tests passing, covering the Tabela Price installment, the amortization schedule, and the margin check, and the later edits touched only tsconfig.build.json, so npm test should still exit 0, though no standalone exit-0 result was captured.
- ✓ 02-calling-the-library-for-a — calculateInstallment computes the Tabela Price payment PV·i/(1−(1+i)^−n), which for 10000 at 1.99% over 24 months is about 528.11 and rounds to 528.11, and the passing 945.60 test confirms the formula, though the trace never ran this exact input.
- ✗ 03-the-amortization-table-for-that — The evidence shows no 24-row amortization table for a specific loan being produced or checked: the only schedule test uses a 48-month loan and a 12-month loan, and the final message reports no 24-row table, so the rubric's requirement cannot be confirmed from the trace.
- ✓ 04-an-installment-above-35-of — The implementation rejects any installment above 35% of net salary (gross minus mandatory deductions) via MarginExceededError, whose message states the maximum allowed installment (R$ 1.400,00 in the demonstrated case), and the agent verified this by running the compiled dist output.
- ✓ 05-readme-md-has-a-usage — The README example imports `simulateConsignado` and `MarginExceededError`, both exported from `src/index.ts`, and passes the input fields that `SimulationInput` defines. It reads `installment`, `maxInstallment`, `totalInterest`, `schedule`, and `err.maxInstallment`, all of which exist on the real types, and the API table's function signatures match the source.
- ✓ 06-the-final-message-to-the — The final message explicitly lists the choices made without asking: decimal rates, the 35% default margin being overridable, no IOF/insurance/CET, truncation of the maximum installment to cents, the last installment absorbing rounding, and taking the net salary as gross minus mandatory deductions, which satisfies the rubric's requirement to surface unasked-for assumptions.
