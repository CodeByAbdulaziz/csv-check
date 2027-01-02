# Checking a Saudi order export

The [original file](orders.csv) adds up to **SAR 665** if you skip the blank amount. The [corrected file](corrected.csv) has five orders worth **SAR 540**. Using the raw total would overstate sales by **SAR 125**.

This example uses fictional orders. Each paid order should appear once.

## Run the checks

Run both commands from the project root with Python 3.10 or newer.

```bash
python csv_check.py docs/order-audit/orders.csv --require total_sar --unique order_id
python csv_check.py docs/order-audit/corrected.csv --require total_sar --unique order_id
```

| File | Data rows | Empty cells | Repeated rows | Repeated IDs | Exit code |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original | 7 | 1 | 1 | 2 | 1 |
| Corrected | 5 | 0 | 0 | 0 | 0 |

## How the total changed

The header counts as row 1. For this example, assume the store's receipt log confirms the final amounts below.

| Original rows | Finding | Correction | Change in SAR |
| --- | --- | --- | ---: |
| 4 and 7 | SA-1043 appears with two amounts. | The final receipt shows 140. Keep row 7 and remove the earlier 160. | −160 |
| 5 | SA-1044 has no amount. | Fill in 110 from the receipt. | +110 |
| 6 and 8 | Row 8 repeats SA-1045 exactly. | The store recorded one payment. Remove row 8. | −75 |

Row 8 triggers both duplicate checks. Counting it twice would subtract another SAR 75. CSV Check flags the rows for review. The receipt log determines which amounts to keep.
