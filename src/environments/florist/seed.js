// Demo catalogue and inventory. reset=true restores stock and clears orders.
export const FLOWERS = [
  { id: 'F-ROSE-RED', name: 'Red Rose', color: 'red', category: 'rose', unit: 'stem', unit_price: 3.5, stock: 120, occasions: 'romance,anniversary,valentine,love', description: 'Classic long-stem red rose.' },
  { id: 'F-ROSE-WHITE', name: 'White Rose', color: 'white', category: 'rose', unit: 'stem', unit_price: 3.25, stock: 60, occasions: 'wedding,sympathy,anniversary', description: 'Elegant long-stem white rose.' },
  { id: 'F-ROSE-PINK', name: 'Pink Rose', color: 'pink', category: 'rose', unit: 'stem', unit_price: 3.25, stock: 8, occasions: 'birthday,thank you,romance', description: 'Soft pink garden rose.' },
  { id: 'F-ROSE-YELLOW', name: 'Yellow Rose', color: 'yellow', category: 'rose', unit: 'stem', unit_price: 3.0, stock: 40, occasions: 'friendship,birthday,get well', description: 'Cheerful yellow rose.' },
  { id: 'F-LILY-WHITE', name: 'White Lily', color: 'white', category: 'lily', unit: 'stem', unit_price: 4.5, stock: 0, occasions: 'sympathy,wedding', description: 'Fragrant white oriental lily.' },
  { id: 'F-LILY-STARGAZER', name: 'Stargazer Lily', color: 'pink', category: 'lily', unit: 'stem', unit_price: 5.0, stock: 25, occasions: 'birthday,celebration', description: 'Bold pink stargazer lily.' },
  { id: 'F-SUNFLOWER', name: 'Sunflower', color: 'yellow', category: 'sunflower', unit: 'stem', unit_price: 2.75, stock: 50, occasions: 'friendship,get well,birthday', description: 'Bright large sunflower.' },
  { id: 'F-TULIP-RED', name: 'Red Tulip', color: 'red', category: 'tulip', unit: 'stem', unit_price: 2.5, stock: 70, occasions: 'romance,spring', description: 'Dutch red tulip.' },
  { id: 'F-TULIP-PINK', name: 'Pink Tulip', color: 'pink', category: 'tulip', unit: 'stem', unit_price: 2.5, stock: 45, occasions: 'birthday,mothers day,spring', description: 'Dutch pink tulip.' },
  { id: 'F-ORCHID-PURPLE', name: 'Purple Orchid', color: 'purple', category: 'orchid', unit: 'pot', unit_price: 34.0, stock: 6, occasions: 'thank you,corporate,housewarming', description: 'Potted phalaenopsis orchid.' },
  { id: 'F-CARNATION-RED', name: 'Red Carnation', color: 'red', category: 'carnation', unit: 'stem', unit_price: 1.75, stock: 90, occasions: 'mothers day,celebration', description: 'Long-lasting red carnation.' },
  { id: 'F-GERBERA-MIX', name: 'Gerbera Daisy', color: 'mixed', category: 'daisy', unit: 'stem', unit_price: 2.25, stock: 55, occasions: 'birthday,get well,friendship', description: 'Mixed-colour gerbera daisies.' },
  { id: 'F-PEONY-PINK', name: 'Pink Peony', color: 'pink', category: 'peony', unit: 'stem', unit_price: 6.5, stock: 0, occasions: 'wedding,romance', description: 'Lush pink peony (seasonal).' },
];

export function seed(db, clock, { reset = false } = {}) {
  if (reset) db.exec('DELETE FROM florist_order_items; DELETE FROM florist_orders; DELETE FROM florist_flowers;');
  const insert = db.prepare(`INSERT INTO florist_flowers (id, name, color, category, unit, unit_price, stock, occasions, description)
    VALUES (@id, @name, @color, @category, @unit, @unit_price, @stock, @occasions, @description) ON CONFLICT(id) DO NOTHING`);
  for (const f of FLOWERS) insert.run(f);
}
