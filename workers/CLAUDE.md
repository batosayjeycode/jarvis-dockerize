# workers

## Project Type
RabbitMQ async message consumers (Node.js, JavaScript). Collection of 45+ independent workers for background processing.

## Entry Point
Each worker has its own `index.js` under its subdirectory.

## Key Worker Categories
```
workers/
  bulk-order-status-change/     # Order status batch updates
  create-bulk-order/            # Bulk order creation
  create-bulk-order-vn/         # Vietnam market bulk orders
  create-bulk-voucher/          # Voucher generation
  csv-imports/                  # CSV data import (77 sub-workers)
  delivery-slip-print/          # Print job processing
  denormalize-user-data-update/ # User data sync
  ecommerce-logs/               # E-commerce event logging
  export-data-admin/            # Admin data exports
  friday-to-cerebro-sync/       # Friday ↔ Cerebro data sync
  ... (17+ more)
```

## Key Dependencies
- `mongoose` / `mongodb` — MongoDB
- `axios` — HTTP client
- `moment` — Date handling
- `puppeteer` — Headless browser (for PDF/print jobs)
- `wkhtmltopdf` — PDF generation
- `csvtojson` / `@json2csv/node` — CSV processing
- `nunjucks` — HTML templating
- `pg` — PostgreSQL
- `sociolla-core` — Shared utilities (RabbitMQ client, logger, etc.)

## Important Patterns
- Each worker is **independent** — it connects to RabbitMQ, processes a specific queue, then exits or loops
- Workers share infrastructure via `sociolla-core` (RabbitMQ connection, MongoDB connection)
- CSV import workers are the most complex (77 variants for different data shapes)
- No TypeScript — plain JavaScript

## When Working on Workers
- Identify the specific worker folder first — don't read all 45
- Check `sociolla-core/lib/` for shared RabbitMQ/MongoDB connection patterns
- Each worker typically: connect → consume queue → process → ack/nack
