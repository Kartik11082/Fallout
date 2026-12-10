# Mortgage Lending Story (2007–2017)

How U.S. mortgage lending collapsed after 2008 and recovered, told from the public loan-level records that lenders reported to the CFPB for 2007–2017. This glossary covers the story the dashboard tells, the data platform that rebuilds it from the source files, and the forecasts and Ask box built on top.

## Source data

**Source File**:
One file downloaded from the CFPB historic data page, identified by its URL and SHA-256 fingerprint.
_Avoid_: dump, extract, raw file

**LAR Record**:
One row in a loan application register Source File: one action a Lender reported, whatever that action was.
_Avoid_: loan, row, application (an Application is narrower)

**Activity Year**:
The year the Lender took the reported action, not the year the borrower applied. An application made in December 2008 and closed in January 2009 belongs to 2009.
_Avoid_: loan year, application year, as-of year

**Verified Year**:
An Activity Year whose Source File has a recorded fingerprint and whose loaded LAR Record count equals the count the CFPB publishes for that file. Only data from Verified Years is described as HMDA data.
_Avoid_: validated year, clean year

## Lending activity

**Application**:
A request for a loan that a Lender received and acted on: a LAR Record with `action_taken` 1–5. Purchased Loans and Preapproval Requests are not Applications (Federal Reserve convention, decided 2026-11-30).
_Avoid_: record, request, loan

**Purchased Loan**:
A LAR Record for a loan a Lender bought from another institution. It is a transfer between lenders, never borrower demand.
_Avoid_: purchase (that means a home-purchase loan), secondary sale

**Origination**:
An Application that ended with the loan being made.
_Avoid_: approval, funded loan, closed loan

**Origination Rate**:
Originations divided by Applications, within one Activity Year.
_Avoid_: approval rate (that is a different measure)

**Preapproval Request**:
A request asking whether the Lender would lend up to an amount, before a home is chosen (`action_taken` 7 or 8). Reported separately and not counted as an Application (decided 2026-11-30). An approved request the borrower went on to use shows up as an Application with `preapproval = 1`, not as 7 or 8. Reporting code 8 was optional in 2007–2017, so there is no preapproval denial rate, only counts (decided 2026-12-01).
_Avoid_: prequalification

**Denial**:
An Application the Lender turned down (`action_taken` 3). A denied Preapproval Request (7) is counted separately, as a preapproval denial.
_Avoid_: rejection, decline

**Approval**:
An Application the Lender said yes to, whether or not a loan followed: an Origination (1) or an application approved but not accepted (2).
_Avoid_: origination (an Origination is one kind of Approval)

**Decided Application**:
An Application the Lender made a decision on: approved or denied (`action_taken` 1–3). Withdrawn (4) and incomplete (5) files are not decided.

**Denial Rate**:
Denials divided by Decided Applications, within one Activity Year.

**Approval Rate**:
Approvals divided by Decided Applications, within one Activity Year (equal to 1 − Denial Rate). It uses a different denominator from Origination Rate, so the two aren't directly subtracted. The "approved but walked away" story is the count of `action_taken` 2.

**Real Dollars**:
Originated loan dollars restated in 2017 prices, using the annual average of the consumer price index for all urban consumers (CPI-U). Dollars as reported, without this adjustment, are nominal dollars.
_Avoid_: inflation-adjusted dollars, constant dollars

## Story turning points

All three are measured against 2007, the last year before the crisis, and computed from the data, so they can change as more years load.

**Trough Year**:
The Activity Year from 2008 on with the lowest Real Dollars originated (decided 2026-12-03).
_Avoid_: floor year, bottom year

**Dollar Recovery Year**:
The first Activity Year after 2007 whose Real Dollars originated reach at least 95% of 2007's. If no loaded year reaches it, there is no Dollar Recovery Year yet.
_Avoid_: recovery year (unqualified: dollars and Applications recover differently)

**Volume Recovery**:
Applications in the latest Verified Year as a share of 2007's Applications. A number, not a year.
_Avoid_: recovery rate, recovery year

## Lenders

**Lender**:
An institution that reported HMDA data in a given Activity Year, identified by its respondent ID together with its agency code. Many Lenders are non-bank mortgage companies.
_Avoid_: bank, institution, respondent (the official HMDA word, used only when quoting the source)

**Parent Lender**:
The top holding company a Lender belongs to, as listed in that year's Panel file. If Panel names no top holder, the direct parent is used. A Lender with neither (an independent Lender) is its own Parent Lender (decided 2026-12-01).
_Avoid_: owner, group, parent (Panel's "Parent" columns hold the direct parent, which differs from the top holder for some Lenders)

## Loan types

**Government-Backed Loan**:
A loan insured or guaranteed by FHA, VA, or FSA/RHS.
_Avoid_: government loan, conforming loan

**Conventional Loan**:
A loan with no government insurance or guarantee.
_Avoid_: conforming loan (a size-limit concept these records do not flag), private loan

## Forecasts and models

**Forecast Origin**:
The last Activity Year of data a forecast is allowed to use.
_Avoid_: cutoff, as-of year

**Backtest Fold**:
One forecast made from a Forecast Origin and scored against a later Activity Year that the forecast did not see.
_Avoid_: split, test window

**Naive Baseline**:
The forecast that repeats the last observed value. Every model is compared with it on the same Backtest Folds.
_Avoid_: benchmark, dummy model

**MASE**:
Mean absolute scaled error: a forecast's error divided by the Naive Baseline's one-step error on the same Backtest Fold's training years. The Naive Baseline itself scores above or below 1 on later years, so a model beats it when its MASE is lower than the Naive Baseline's on the same folds (`mase_vs_naive` below 1).

**WAPE**:
Weighted absolute percentage error: total absolute error divided by total actual value.
_Avoid_: MAPE (averages per-point percentages, which small values distort)

**Empirical Interval**:
A forecast range built from the errors of earlier Backtest Folds, not from a model's own assumptions.
_Avoid_: confidence interval, prediction interval

**Selector**:
A forecast that, on each Backtest Fold, uses whichever candidate model did best on the years up to the Forecast Origin. It is scored like any other model. Not used since 2026-12-08 (spec D60).
_Avoid_: best model, ensemble

**Frozen Configuration**:
The kind of classifier and its settings, chosen once on 2007 and used unchanged to train for every later year.
_Avoid_: final model (the settings are frozen, not one trained model)

**Drift**:
The loss of a model's accuracy on Activity Years later than those it was trained on.
_Avoid_: decay, data drift (that means the inputs changed, not the accuracy)

**Pool Swap**:
A split of the change in Denial Rate since 2007 into the part explained by who applied (the denials a model trained on 2007 expects for that year's applications) and the unexplained rest.
_Avoid_: decomposition (that is the split by loan type and purpose)

**Protected Attribute**:
The race, ethnicity or sex of an applicant or co-applicant.
_Avoid_: demographic, sensitive feature

**Fairness Audit**:
A comparison of a model's outcomes and errors across Protected Attribute groups, for a model that does not use those attributes as inputs.
_Avoid_: bias test

## Ask box

**Ask Function**:
One of the fixed chart actions the Ask box can perform. A question that fits none of them is not answered.
_Avoid_: intent, tool, query

**Structured Chart State**:
An Ask Function together with its parameter values, checked against the registry of Ask Functions.
_Avoid_: chart spec, query

**Call Confidence**:
The lowest confidence the language model reported for the Ask Function it chose or for any parameter value the Structured Chart State uses.
_Avoid_: score, accuracy
