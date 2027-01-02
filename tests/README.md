# Test results (Jan 2027)

All tests use FXCM 5-minute **mid-price** candles for 2019–2026, with the spread in pips. Costs are included: the spread plus 0.5 pip a trade.

**Fixed engine:**
- A working random generator (mulberry32).
- Each trade is compared with 40 random entries: same pair, same time of day, within 90 days, same stop size, exits and costs.
- "Previous day" is the trading day that ends 17:00 New York.
- "Bid/ask" fills: a buy limit fills only when the ask reaches it.

**Pass rule:** total R above 0, both 2019–22 and 2023–26 above 0, and at least 950 of 1000 random-entry runs beaten.

## A+ (sweep → BOS → FVG/IFVG → Fib 0.705 limit, 1:2, 15-minute candles): RETIRED

Bid/ask fills, Fib 0.705, 1:2:

- **Step 2, EUR/USD, GBP/USD, USD/JPY** (`fixed_step2.txt`):
  - 391 trades, 37.9% won, 38.2% needed to break even, −3.6R
  - 2019–22 +3.7R, 2023–26 −7.3R
  - beat 837/1000 random entries → **FAIL**
- **Step 3, 5 pairs it had never seen** (AUD/USD, USD/CAD, USD/CHF, EUR/JPY, GBP/JPY; `fixed_step3.txt`):
  - 691 trades, 35.5% won, 38.6% needed, −58.3R
  - 2019–22 −3.9R, 2023–26 −54.3R
  - beat 763/1000 → **FAIL**
- **All 8 pairs together** (from the two trade files):
  - 1,082 trades, 36.3% won, 38.5% needed, −61.8R

- **Rechecked Jan 2 2027** after fixing the same 0-pip spread bug in `bt7_fixed.cjs` (bid/ask sides confirmed correct). All 8 pairs in one run (`fixed_8pairs_v2.txt`): 1,082 trades, 36.3% won, 38.5% needed, −61.8R, beat 843/1000 → **FAIL**. The result is unchanged.

The A+ is retired. It is not to be tuned, filtered or cut down to its best pairs.

## EUR/USD Morning Sell: PAPER ONLY, passed the backtests, not proven live (`morning_sell_results.txt`)

**Rules:** the same as the original test (`bt4.cjs`), unchanged.
- Sell EUR/USD at the open of the first 5-minute candle at or after 02:00 New York.
- Exit at the close of the last candle before 08:00 New York, or earlier at the safety stop.
- The safety stop is 2× the average |08:00 open − 02:00 open| of the last 20 days. There is no target. R = the stop distance.
- Picked from at least 18 rules and variants (7 in `bt.cjs`, 7 in `bt3.cjs`, 4 stop sizes in `bt4.cjs`). The original `bt4.cjs` used the broken random generator.

**Costs:** sell at the bid, buy back at the ask, so the full FXCM spread is paid once per trade. Add 0.5 pip commission once per trade, plus any extra cost. Spreads are used as recorded: none are missing, and a negative spread (crossed quotes) counts as 0.

| Period | Extra cost | Trades | Won | Total | Pips a trade | 1st half / 2nd half | Worst losing stretch | Result |
|---|---|---|---|---|---|---|---|---|
| 2019–2026 | 0 | 1,937 | 50.7% | +28.7R | +0.63 | +10.7R / +18.0R | −13.8R | PASS (980/1000) |
| 2019–2026 | 0.5 pip | 1,937 | 50.2% | +2.3R | +0.13 | −2.9R / +5.1R | −18.9R | **FAIL** |
| 2019–2026 | 1 pip | 1,937 | 49.4% | −24.2R | −0.37 | −16.4R / −7.8R | −32.3R | FAIL |
| 2012–2018 | 0 | 1,804 | 51.6% | +98.4R | +2.83 | +56.4R / +42.0R | −12.1R | PASS (1000/1000) |
| 2012–2018 | 0.5 pip | 1,804 | 51.2% | +79.8R | +2.33 | +46.5R / +33.3R | −14.0R | PASS |
| 2012–2018 | 1 pip | 1,804 | 50.6% | +61.1R | +1.83 | +36.6R / +24.5R | −15.8R | PASS |

- Random entries beaten, rerun with the corrected sides: 980/1000 (2019–2026) and 1000/1000 (2012–2018). Version 1's 979/1000 came from the swapped version.
- The results by year, and 5 trades worked by hand, are in `morning_sell_results.txt`.
- The edge was about 2.8 pips a trade in 2012–18. Since 2019 it is about 0.6 pip, so half a pip of extra cost removes most of it.
- With the original bt4 cost model (mid prices, the 02:00 spread + 0.5 pip at entry), 2019–2026 is +27.9R. The site used to show +27.6R, which had 0-pip spreads wrongly counted as 1 pip.
- **Withdrawn:** version 1's bid/ask figures (+46.3R for 2019–2026, +115.1R for 2012–2018) had the bid and ask swapped, which gave the spread back instead of charging it.

**Rules frozen: no more backtests or variations. Pings are off.** Every trade from 4 Jan 2027 is still logged on the `ledger` branch (`aplus_ledger.csv`, strategy `morning-sell`, rule version 1), with an ENTRY row and a RESULT row.

**Cost rule:** after 60 trades, the average total cost per trade (spread + slippage + commission, from the demo quotes) is reported. Above 0.9 pip, the rule is retired. Below 0.9 pip, it stays on paper, which alone does not make it ready for real money.
- `morning_sell_quotes.csv` logs the demo account's real bid and ask at 02:00 and 08:00 New York, the site price, half spread, slippage, commission and the total cost per trade.
- This needs the GitHub secrets `BROKER_TOKEN` and `BROKER_ACCOUNT` (an OANDA practice account), plus the repo variable `BROKER_COMMISSION_PIPS` if the account charges commission.

## Files

- `bt7_fixed.cjs` is the A+ backtest. Run it with:
  `TF=15 PRICE=mid node bt7_fixed.cjs <candle folder>`
  For Step 3, add `PAIRS=AUDUSD,USDCAD,USDCHF,EURJPY,GBPJPY`.
- `bt7_fixed_trades_step2.csv` and `bt7_fixed_trades_step3.csv` hold every trade, in both fill modes.
- `morning_sell_fixed.cjs` is the Morning Sell retest. Run it with:
  `node morning_sell_fixed.cjs <candle folder>`
  Options: `YEARS=2012-2018 SPLIT=2016` for the older data, `EXTRA=0.5` for extra cost, `FILL=spread` for the original cost model, `SHOW=5` to print sample trades.
- The candle files are not included because they are large. They are built from FXCM's free 1-minute candles (candledata.fxcorporate.com).
