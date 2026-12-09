# Archived Municipal Baseline Data (Before Removal from UI Code)

## 1. Source & Provenance
- **Source File:** `src/lib/enrolleePopulationData.js` (CSV copy preserved in `docs/removed-baseline-data.csv`)
- **Additional Sample/Seed Sources Found:** `src/lib/mswdData.js` (`baselineCdcs`, `baselineAssessments`, `baselineActivityReports`) and `src/lib/curriculumData.js` (`realCdcsList`, `realTeachersList`)
- **Label:** `Official Municipal Baseline • As of June 22, 2026`
- **Office / Jurisdiction:** Municipal Social Welfare and Development Office (MSWDO), Manolo Fortich, Bukidnon
- **School Year:** `2026-2027`

### Recorded Summary Totals (`enrolleePopulationSummary`)
| Metric | Value | Notes / Discrepancies |
| --- | ---: | --- |
| Total Barangays | 22 | Matches `public.barangays` (22 rows). |
| Total CDCs | 62 | Summary object says `62`, but `barangayEnrolleesData` actually has **63 rows** (Maluko includes `MALAMBAGO CHILD`, though `realCdcsList` lists Malambago under Mambatangan). |
| ITED (0–2 y/o) | 439 | Infants & Toddlers. |
| Pre-K 1 (3–3.11 y/o) | 1,001 | |
| Pre-K 2 (4–4.11 y/o) | 1,596 | |
| 5 Years Old (Transition) | 5 | All 5 are in Damilag (`MENZI CHILD`). |
| **Grand Total Enrollees** | **3,041** | Sum of row totals in `barangayEnrolleesData` differs slightly in Guilang-guilang (`23+31+45 = 99`, vs `barangayTotal: 108`, while summary `grandTotal` is `3,041`). |

## 2. Classification: Official Census Data vs. Demo Data
- **`enrolleePopulationData.js` (3,041 census):** Appears to be a **historical MSWDO headcount snapshot** (truncated PDF/Excel center names like `UPPER GUILANG-`, `POBLACION GUILANG-`, specific per-center counts as of June 22, 2026). It is **NOT** live system registration data and does **NOT** match the live `students`/`enrollments` tables (which currently hold registered app users).
- **`mswdData.js` (`baselineAssessments`, `baselineActivityReports`, `baselineCdcs`):** Clearly **synthetic/demo data** (invented learner names like *"Liam Gabriel M. Ladao"*, *"Chloe Danielle P. Alloso"*, fabricated Oct 2026 assessment dates, fixed attendance rates `88%–96%`).
- **`curriculumData.js` (`realTeachersList`, `realCdcsList`):** Real Manolo Fortich CDT & CDC reference roster paired with **synthetic contact numbers (`0917-210-4411`, sequential increments) and synthetic emails (`firstname.lastname@earlylearn.ph`)**.

## 3. Recommendation for User Decision
Before deleting static references in Stage 2:
1. **Do NOT show the 3,041 snapshot inside live Admin KPIs or the live Enrollee Population view**, because it misleads administrators into thinking 3,041 accounts are registered in the system when only live database learners are enrolled.
2. **Decision needed:** Should we simply keep `docs/removed-baseline-data.csv` + `docs/removed-baseline-data.md` as an offline archive, OR import the June 22, 2026 snapshot later into a separate, clearly labeled `historical_municipal_baselines` reference table (never mixed with live `students` counts)?
