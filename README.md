# RetirePlus ("Someday")

A simple, fun Australian retirement planner for people who don't want to be accountants.

Say what you want, say what you've got, and it shows **when you can retire, what you need, and what to do about it** (with dates). Everything is in today's dollars, per week.

**Live app:** https://daviddef.github.io/RetirePlus/

## What it does

- **Dream week:** Cosy, Comfy or Fancy (from ASFA's Retirement Standard), or "My numbers" built from your own costs list.
- **What you have:** super, shares, savings, an optional investment property, and loans (run forward month by month).
- **Couples:** two ages and two incomes; each person's Age Pension starts at their own 67.
- **Age Pension (assets test), super guarantee, caps and Payday Super** for 2026-27.
- **Later life:** spending that eases after 75, plus optional care at home or a stay in an aged care home.
- **Your real costs:** every cost line has a "today" and a "retired" amount and a must-have or nice-to-have tag. Trim them and see the effect.
- **What-ifs:** keep several versions of your plan and compare them side by side.
- **Quests:** a dated to-do list (merge lost super, use your tax-time top-up room, book your pension check).

## Privacy

There is no server and no tracking. Your plan is saved only in **your own browser** (`localStorage`). Use **Backup and restore** in the app to copy your plan to another device. The numbers in this repo are generic examples. Never commit real personal data here: this repository is public.

## Run it locally

Open `index.html` in a browser. There is nothing to install.

## Edit it

`index.html` is generated. Edit the sources in `src/` and rebuild:

```
python3 build.py
```

- `src/template.html`: the page markup (`{{holes}}`, `sc-for`, `sc-if`)
- `src/plan.js`: the planner logic and money model
- `src/runtime.js`: a tiny renderer that keeps inputs focused while you type

## Important

General information only, not financial advice. Rates and thresholds were gathered from ASFA, the ATO, Services Australia and the Department of Health in December 2026 and several change each 1 July, 20 March and 20 September. Check them before relying on any number. The model uses simple assumptions (assets test only, one steady investment return, plan runs to age 95); see the list of simplifications in the app's notes.
