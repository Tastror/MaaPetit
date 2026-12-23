# Crop Planning Data and Open Questions

This reference covers a single crop planning calculation. The modules live under `client/src/utils/`. For the existing catalog and Radiant tools, see [Workbenches](../manual/features/workbenches.md).

## Data shared with the community and player inputs

The project shares its crop catalog, harvest counts, Radiant weights and pity rules with the community through the handbook and Radiant tool. The planner reuses these data. Players enter their stock and current pity count. Each base rate for Plump, Strange and King formation is labeled as an estimate or an observation when available.

| Source | What the planner reads | Scope |
| --- | --- | --- |
| `CROP_CATALOG` in `cropPlantingData.ts` | 17 crops, 153 fruits, 68 Radiant variants, single-day flag, harvest count and prices | Join crops by `seedId` and specific variants by `fruitId`. Prices do not affect King probability |
| `client/src/data/handbook/cropDetails.json` | Fruit IDs for stunted, normal, Strange, Plump and Dreamcrown forms | Use `odd` for Strange and `bountiful` for Plump. The per-harvest fruit cap `maxFruits` cannot establish how many plants can be transplanted |
| `RADIANT_PITY_TABLE`, `mutants` and `cropRadiant.ts` | Ordinary King streak, base weights, induction colors, thresholds and bonuses | These apply after King formation. The Radiant tool and planner use the same function |
| `pityCount` in `useCropProgress` | A player-entered ordinary King streak from 0 to 4 | Use this as the initial streak. A collection mark only shows that the item was obtained at least once |
| `petitServerDayKey` and `shiftDay` | The game date at the selected server's 06:00 reset, plus whole calendar days | A one-day crop matures at the next 06:00. Sowing at 05:59 and at 06:00 falls on different game days |

## Added planning data

### Maturity, regrowth and King retries

`cropPlannerData.ts` separates time to first harvest from harvest count. It uses the existing single-day flag and a checked list of two-day crops, including melon and corn. Check new crops individually before assigning a duration. The growth stage count `stages` alone cannot establish it.

| Crops | Resets to first harvest | Maximum harvests | Resets after each picking | Resets before a King retry |
| --- | --- | --- | --- | --- |
| Wheat, rice, chili, garlic, dragon fruit | 1 | 1 | None | 1 |
| Tomato, passion fruit, melon, potato, pineapple, cabbage, corn, strawberry, cucumber, carrot, eggplant, blueberry | 2 | 3 | 2 | 2 |

Players confirmed that each harvest and King retry takes one growth cycle, measured in 06:00 resets on the selected server. The table and examples assume natural growth without Fast-Grow Fertilizer. Whether it shortens the wait after a failed King check remains unverified.

- `cropHarvestDay` counts from sowing for the first harvest and from the **actual previous picking date** thereafter. Tomatoes sown on March 1 mature on March 3. Picking them on March 4 moves the second harvest to March 6.
- `cropKingRetryDay` counts from the game day of a failed check. Leave the square in place for another check at the next maturity. After a failure on March 3, wheat retries on March 4 and tomatoes on March 5. Failure consumes no plants and uses no harvest.

### Snapshot and plots

`cropPlannerInput.ts` captures one calculation. All groups share a total of 1–90 available plots. Goals can specify Plump, Strange, any King, any Radiant King or a specific Radiant variant. Any King includes Radiant variants. Subtract harvests already credited to each goal from the requested count, down to zero.

The caller allocates each existing harvest to a single goal before setting `owned`. For example, a player needs one King of any kind and one specific variant. Crediting their only matching fruit to the variant leaves the first goal one short. The snapshot stores counts, so it cannot detect duplicate credits. Only calculation fields from goals and rates pass to the worker.

Planting level and unlocks from `PLANTING_LEVELS` are for display only. The snapshot omits levels. They have no effect on goals, rates, plots or duration.

For each seed ID, enter seed count, mature transplantable Plump and Strange plants, and amounts to reserve. Plant totals include reserves. All goals for the same crop share the remaining stock after reserves are subtracted once. Missing stock contributes no available units. The snapshot neither imports previous plans nor changes inventory or collection records.

Players have confirmed that success consumes all four plants and failure consumes none. The planner models disjoint 2×2 squares of the same crop. Each needs one Plump plant, one Strange plant and two seeds. With 90 plots, at most 22 squares fit with two plots left. Limited stock can reduce this capacity. Illustrations with overlapping plants do not establish independent attempts.

`kingSetsFromStock` counts complete sets of materials for one crop. `maxKingSquares` also limits concurrent squares by area. With four plots and five sets, a player can start one square and reuse those plots for the remaining four sets after successive Kings.

### Provisional rates and community calibration

With limited observations, `PROVISIONAL_CROP_RATES` in `cropPlannerRates.ts` sets Plump, Strange and King formation to **10% each** for initial estimates. These estimates do not quantify the effects of neighbor count, watering or fertilizer. Each event has a different denominator, so adding the rates would be misleading. Calibration with community samples may change both the expected time to completion and the recommended plot allocation.

| Event to calibrate | Denominator | Numerator |
| --- | --- | --- |
| Plump (`giant`) | Plants reaching maturity next to the same crop | Plants that became Plump |
| Strange (`alien`) | Plants reaching maturity next to another crop | Plants that became Strange |
| King (`king`) | Actual checks of eligible squares | Kings formed, including Radiant variants |

Override each rate by seed ID and event. The snapshot saves rates and sources only for target crops. In mixed plantings, a companion crop can provide adjacency without a yield estimate. Include that crop as a target to count its harvest.

- An omitted rate or an empty sample keeps the provisional estimate. An `assumption` supplies a percentage. An explicit `null` marks the rate as unknown and disables the estimate.
- An `observation` records successes and attempts. For distinct records of the same crop and event under matching conditions, `poolCropObservations` adds successes and attempts separately. For example, 1/5 and 1/20 give 2/25, or 8%. An explicit 0% and a sample with zero successes such as 0/12 both give zero.

Record the crop, neighboring plants, watering, fertilizer, date and whether the check was a retry. Whether first checks and retries have the same success rate remains unknown. Group records by condition and remove duplicates before pooling. Exclude unverified checks from the denominator. Neighbor bonuses are weights. The 4% and 8% in fertilizer descriptions apply to gold three-star quality. Neither supplies a base rate for these events.

### Radiant pity and probability per square

The planner and Radiant tool share the five pity levels in `RADIANT_PITY_TABLE`. Ordinary King streaks of 0, 1, 2, 3 and 4 give Radiant chances of 10%, 20%, 50%, 60% and 100% **given the next successful King formation**. The first tier's 10% applies to a different event from the provisional King formation rate. Failed checks do not increase the streak. The workbench stores a single manual value. Whether different crops share a streak in the game remains unknown.

To include induction bonuses, pass the number of neighboring plants with each color tag explicitly in the `colors` argument to `cropAttemptChance`. Omitting it applies no bonus. A plant can carry multiple tags, so tag counts alone cannot establish whether a layout fits.

Multiply King formation probability by the conditional Radiant probability and the variant's share of the Radiant pool. With the provisional 10% King rate and a 30% share, a streak of 0 gives a 3% chance of that variant given a King and a **0.3%** chance per square. At a streak of 4, the chance per square rises to **3%**. If the King rate is unknown, the conditional figure remains available. If the streak is unknown, the chance of any King is still available.

## Open questions affecting the solver

| Question | How to verify | Impact |
| --- | --- | --- |
| How are squares that share plants evaluated? | Track layout, maturity, King formation and plants consumed in each square | The planner counts disjoint squares only. The benefit of overlap remains unknown |
| Do different crops share pity, and how are simultaneous checks ordered? | Alternate crops and record streaks before and after each King along with the order of same-day results | Multi-goal priorities may change. Individual chances cannot simply be added |

These uncertainties can change which allocation finishes sooner. Report known capacity and conditional chances when the inputs needed for an estimate are missing. Identify assumptions alongside any projected duration.
