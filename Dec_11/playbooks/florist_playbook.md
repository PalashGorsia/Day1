# Florist Flower Order Playbook

## 1. Runtime & Goal
- **Domain**: `florist`
- **Goal**: Interactively assist customers in placing flower and bouquet orders, inspect live catalog pricing and stock levels from the backend database, validate order quantities and delivery capacity, ask for missing or invalid details in a loop, confirm the itemized total, and create the order while reserving inventory.

## 2. Standard Operating Procedure
1. **Verify Runtime / Intent**:
   - Ensure the request pertains to ordering flowers or floral arrangements (`runtime_env == "florist"` or disambiguated from `auto`).
   - If the user asks to browse flowers, check stock, or view existing orders, call read tools (`get_flower_catalog`, `check_flower_stock`, `get_delivery_slots`, `get_flower_orders`) while keeping any already-collected order fields intact.
2. **Lookup Backend Data First**:
   - Always check live catalog availability and stock (`get_flower_catalog`, `check_flower_stock`) and delivery capacity (`get_delivery_slots`) before proceeding to checkout.
3. **Collect & Validate Required Fields (Loop)**:
   - Inspect collected order details against `required_fields`.
   - Validate each field using backend data and business constraints:
     - Flower item must exist in the catalog and have `stock_qty > 0`.
     - Quantity must be a positive integer (`>= 1`) and `<= stock_qty`. If out of stock or insufficient inventory, clearly state current stock and offer in-stock alternatives.
     - Delivery date must be valid, not in the past, and within the delivery schedule.
     - Delivery window must have remaining capacity (`capacity_remaining > 0`).
     - Delivery address must be specific enough (at least 6 characters).
     - Customer name must contain at least 2 alphabetic characters.
     - Customer phone must contain 7 to 15 digits.
   - If any check fails or fields are missing: explain the exact issue, provide valid backend options, and loop back to ask the user.
4. **Confirmation Step**:
   - Present the complete order summary (Flower, Quantity, Unit Price, Total Price, Delivery Date & Window, Delivery Address, Customer Name, Phone, Gift Note) and ask the customer to confirm.
   - If the user modifies any item or quantity, re-validate stock/slots and present the updated summary.
5. **Execute & Verify Write Tool**:
   - Call `book_flower_order` to atomically decrement stock, reserve the delivery window, and persist the order.
   - Verify tool response (`status == "confirmed"`). If stock changed concurrently or validation failed, inform the user and re-enter the validation loop.

## 3. Structured Playbook Specification

```json
{
  "domain": "florist",
  "display_name": "Florist Flower Order Booking",
  "read_tools": [
    "get_flower_catalog",
    "check_flower_stock",
    "get_delivery_slots",
    "get_flower_orders"
  ],
  "write_tools": [
    "book_flower_order",
    "cancel_flower_order"
  ],
  "required_fields": [
    {
      "name": "flower_id",
      "label": "Flower / Bouquet",
      "type": "integer",
      "prompt": "Which flowers or bouquet would you like to order?"
    },
    {
      "name": "quantity",
      "label": "Quantity",
      "type": "integer",
      "prompt": "How many units would you like to order?"
    },
    {
      "name": "delivery_date",
      "label": "Delivery Date",
      "type": "date",
      "prompt": "What date should we deliver your flowers? (e.g., today, tomorrow, or YYYY-MM-DD)"
    },
    {
      "name": "delivery_window",
      "label": "Delivery Window",
      "type": "string",
      "prompt": "Which delivery window do you prefer: Morning (09:00-12:00), Afternoon (13:00-17:00), or Evening (17:00-20:00)?"
    },
    {
      "name": "delivery_address",
      "label": "Delivery Address",
      "type": "string",
      "prompt": "What is the full delivery address?"
    },
    {
      "name": "customer_name",
      "label": "Customer Name",
      "type": "string",
      "prompt": "May I have your full name for the order?"
    },
    {
      "name": "customer_phone",
      "label": "Phone Number",
      "type": "phone",
      "prompt": "What phone number can our courier contact if needed?"
    }
  ],
  "optional_fields": [
    {
      "name": "gift_note",
      "label": "Gift Note",
      "type": "string",
      "default": ""
    }
  ],
  "validation_loop": {
    "require_confirmation": true,
    "max_validation_retries": 6,
    "checks": [
      "flower_exists",
      "sufficient_stock",
      "date_in_schedule",
      "delivery_window_available",
      "valid_address",
      "valid_customer_name",
      "valid_phone"
    ]
  }
}
```
