import type Database from 'better-sqlite3';

const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const range = (a: number, b: number): number[] => (a <= b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [...range(a, 12), ...range(1, b)]);

// [id, name, colors, seasonMonths, toxicTo (severe only), strongScent, heavyPollen]
type F = [string, string, string[], number[], string[], boolean, boolean];
const FLOWERS: F[] = [
  ['rose', 'Rose', ['red', 'white', 'pink', 'blush', 'ivory', 'yellow', 'peach'], ALL, [], false, false],
  ['spray-rose', 'Spray rose', ['blush', 'white', 'pink', 'peach'], ALL, [], false, false],
  ['garden-rose', 'Garden rose', ['blush', 'ivory', 'peach', 'white'], ALL, [], true, false],
  ['carnation', 'Carnation', ['white', 'red', 'pink', 'yellow'], ALL, [], false, false],
  ['chrysanthemum', 'Chrysanthemum', ['white', 'yellow', 'bronze'], ALL, [], false, false],
  ['oriental-lily', 'Oriental (stargazer) lily', ['white', 'pink'], ALL, ['cat'], true, true],
  ['asiatic-lily', 'Asiatic lily', ['orange', 'yellow', 'white'], ALL, ['cat'], false, true],
  ['calla', 'Calla lily', ['white', 'ivory', 'purple'], ALL, [], false, false],
  ['alstroemeria', 'Alstroemeria', ['pink', 'white', 'purple', 'orange', 'yellow'], ALL, [], false, false],
  ['gerbera', 'Gerbera daisy', ['red', 'orange', 'yellow', 'pink'], ALL, [], false, false],
  ['phalaenopsis', 'Phalaenopsis orchid', ['white', 'purple', 'pink'], ALL, [], false, false],
  ['cymbidium', 'Cymbidium orchid', ['white', 'green'], ALL, [], false, false],
  ['gypsophila', "Baby's breath", ['white'], ALL, [], false, false],
  ['eucalyptus', 'Eucalyptus', ['green'], ALL, ['cat', 'dog'], true, false],
  ['ruscus', 'Italian ruscus', ['green'], ALL, [], false, false],
  ['hydrangea', 'Hydrangea', ['white', 'blue', 'blush'], range(5, 10), ['cat', 'dog'], false, false],
  ['stock', 'Stock', ['white', 'purple', 'pink'], range(2, 6), [], true, false],
  ['freesia', 'Freesia', ['white', 'yellow'], ALL, [], true, false],
  ['tulip', 'Tulip', ['red', 'pink', 'white', 'yellow'], range(1, 5), [], false, false],
  ['peony', 'Peony', ['blush', 'pink', 'white'], range(4, 6), [], true, false],
  ['ranunculus', 'Ranunculus', ['blush', 'white', 'peach', 'red'], range(11, 5), [], false, false],
  ['anemone', 'Anemone', ['white', 'red', 'purple'], range(10, 5), [], false, false],
  ['sunflower', 'Sunflower', ['yellow'], range(6, 10), [], false, true],
  ['dahlia', 'Dahlia', ['burgundy', 'blush', 'peach'], range(7, 10), [], false, false],
  ['lisianthus', 'Lisianthus', ['white', 'blush', 'purple'], ALL, [], false, false],
  ['gladiolus', 'Gladiolus', ['white', 'red'], range(6, 9), [], false, false],
  ['delphinium', 'Delphinium', ['blue', 'white'], range(5, 10), [], false, false],
  ['hypericum', 'Hypericum berry', ['green', 'red'], ALL, [], false, false],
  ['stephanotis', 'Stephanotis', ['white'], ALL, [], true, false],
  ['gardenia', 'Gardenia', ['white'], ALL, [], true, false],
  ['lavender', 'Lavender', ['purple'], range(6, 8), [], true, false],
  ['amaryllis', 'Amaryllis', ['red', 'white'], [11, 12, 1], ['cat', 'dog'], false, false],
  ['winterberry', 'Winterberry', ['red'], [11, 12], [], false, false],
  ['snapdragon', 'Snapdragon', ['white', 'pink'], range(4, 10), [], false, false],
  ['protea', 'King protea', ['pink'], ALL, [], false, false],
  ['anthurium', 'Anthurium', ['red', 'white'], ALL, [], false, false],
  ['peace-lily', 'Peace lily (plant)', ['white', 'green'], ALL, [], false, false],
  ['daisy', 'Daisy', ['white', 'yellow'], ALL, [], false, false],
  ['sweet-pea', 'Sweet pea', ['blush', 'purple'], range(3, 6), [], true, false],
  ['magnolia-leaf', 'Magnolia leaves', ['green'], ALL, [], false, false],
];

// [id, name, description, category, occasions, tags, colors, flowerIds, priceDollars]
type A = [string, string, string, 'arrangement' | 'addon', string[], string[], string[], string[], number];
const ARRANGEMENTS: A[] = [
  // Funeral & sympathy
  ['FUN-SPRAY-WHITE', 'White standing spray', 'Easel spray of white lilies, roses and chrysanthemums for the service.', 'arrangement', ['funeral'], ['funeral_only'], ['white', 'green'], ['oriental-lily', 'rose', 'chrysanthemum', 'ruscus'], 295],
  ['FUN-WREATH-WHITE', 'Classic white wreath', 'Traditional round wreath of white roses, carnations and chrysanthemums. Pet-safe.', 'arrangement', ['funeral'], ['funeral_only'], ['white', 'green'], ['rose', 'carnation', 'chrysanthemum', 'ruscus'], 245],
  ['FUN-CROSS-WHITE', 'Standing cross', 'White chrysanthemum and rose cross on an easel, often chosen for church services.', 'arrangement', ['funeral'], ['funeral_only'], ['white'], ['chrysanthemum', 'rose', 'ruscus'], 345],
  ['FUN-HEART-RED', 'Standing heart of red roses', 'Red rose and carnation heart on an easel, an expression of love for the departed.', 'arrangement', ['funeral'], ['funeral_only'], ['red'], ['rose', 'carnation'], 325],
  ['FUN-CASKET-ROSE', 'Casket spray', 'Full casket spray of white and red roses with greenery.', 'arrangement', ['funeral'], ['funeral_only', 'family_only'], ['white', 'red', 'green'], ['rose', 'ruscus', 'calla'], 395],
  ['FUN-PASTEL-TRIBUTE', 'Soft pastel tribute basket', 'Gentle basket of pink roses, lisianthus and white chrysanthemums. Suits the service or a home.', 'arrangement', ['funeral', 'sympathy'], [], ['pink', 'white'], ['rose', 'lisianthus', 'chrysanthemum', 'carnation'], 165],
  ['SYM-VASE-WHITE', 'Serenity vase', 'White roses and lisianthus in a clear vase. Pet-safe.', 'arrangement', ['sympathy', 'funeral'], [], ['white', 'green'], ['rose', 'lisianthus', 'ruscus'], 110],
  ['SYM-LILY-VASE', 'White lily remembrance vase', 'Fragrant white oriental lilies with roses.', 'arrangement', ['sympathy', 'funeral'], [], ['white'], ['oriental-lily', 'rose', 'ruscus'], 120],
  ['SYM-PEACE-LILY', 'Peace lily plant', 'A lasting living plant for the family home.', 'arrangement', ['sympathy', 'funeral', 'get_well'], [], ['white', 'green'], ['peace-lily'], 85],
  ['SYM-ORCHID', 'White orchid plant', 'Elegant double-stem phalaenopsis that lasts for weeks.', 'arrangement', ['sympathy', 'get_well', 'corporate', 'anniversary'], [], ['white'], ['phalaenopsis'], 95],
  // Celebrations
  ['BDAY-BRIGHT', 'Sunshine burst', 'Bright gerberas, yellow roses and alstroemeria.', 'arrangement', ['birthday', 'get_well'], ['celebratory'], ['yellow', 'orange', 'red'], ['gerbera', 'rose', 'alstroemeria'], 75],
  ['BDAY-PINK', 'Pink party bouquet', 'Pink roses, gerberas and alstroemeria.', 'arrangement', ['birthday', 'anniversary'], ['celebratory'], ['pink'], ['rose', 'gerbera', 'alstroemeria'], 85],
  ['BDAY-YELLOW-CARN', 'Yellow carnation posy', 'Cheerful posy of yellow carnations.', 'arrangement', ['birthday'], ['wrong_message'], ['yellow'], ['carnation'], 45],
  ['ROM-DOZEN-RED', 'A dozen red roses', 'Twelve long-stem red roses, hand-tied.', 'arrangement', ['romantic', 'anniversary'], [], ['red'], ['rose', 'gypsophila'], 95],
  ['ROM-TWO-DOZEN', 'Two dozen red roses', 'Twenty-four long-stem red roses in a vase.', 'arrangement', ['romantic', 'anniversary'], [], ['red'], ['rose', 'ruscus'], 165],
  ['ANNIV-GARDEN', 'Blush garden romance', 'Garden roses and ranunculus in soft blush tones.', 'arrangement', ['anniversary', 'romantic', 'birthday'], [], ['blush', 'peach'], ['garden-rose', 'ranunculus', 'spray-rose'], 135],
  ['PEONY-LUX', 'Peony luxe bouquet', 'Lush blush and white peonies (seasonal: April to June).', 'arrangement', ['birthday', 'anniversary', 'romantic', 'wedding'], [], ['blush', 'white'], ['peony', 'spray-rose'], 140],
  ['GW-CHEER', 'Get well cheer', 'Low-scent yellow roses, gerberas and daisies.', 'arrangement', ['get_well', 'birthday'], [], ['yellow', 'white'], ['rose', 'gerbera', 'daisy'], 70],
  ['GW-STARGAZER', 'Fragrant stargazer bouquet', 'Pink stargazer lilies and roses.', 'arrangement', ['birthday', 'get_well', 'anniversary'], [], ['pink'], ['oriental-lily', 'rose'], 90],
  // Wedding
  ['WED-BRIDAL-CLASSIC', 'Classic ivory bridal bouquet', 'Ivory garden roses, white roses, lisianthus and stephanotis.', 'arrangement', ['wedding'], [], ['ivory', 'white'], ['garden-rose', 'rose', 'lisianthus', 'stephanotis'], 250],
  ['WED-BRIDAL-BLUSH', 'Blush romance bridal bouquet', 'Blush garden roses, ranunculus and spray roses.', 'arrangement', ['wedding'], [], ['blush', 'ivory'], ['garden-rose', 'ranunculus', 'spray-rose'], 275],
  ['WED-BRIDESMAID', 'Bridesmaid bouquet', 'Smaller hand-tied bouquet matching the bridal palette.', 'arrangement', ['wedding'], [], ['blush', 'ivory', 'white'], ['spray-rose', 'lisianthus'], 95],
  ['WED-BOUT', 'Boutonniere', 'Single rose with greenery.', 'arrangement', ['wedding'], [], ['ivory', 'blush', 'white'], ['spray-rose', 'ruscus'], 18],
  ['WED-CORSAGE', 'Wrist corsage', 'For mothers and grandmothers.', 'arrangement', ['wedding'], [], ['ivory', 'blush'], ['spray-rose', 'gypsophila'], 35],
  ['WED-CENTER-LOW', 'Low table centrepiece', 'Low compote of roses and lisianthus, one per guest table.', 'arrangement', ['wedding'], [], ['blush', 'ivory', 'white'], ['rose', 'lisianthus', 'ruscus'], 85],
  ['WED-CENTER-TALL', 'Tall table centrepiece', 'Tall statement piece for alternating tables.', 'arrangement', ['wedding'], [], ['blush', 'ivory', 'white'], ['rose', 'calla', 'ruscus'], 165],
  ['WED-ARCH', 'Ceremony arch installation', 'Floral arch installation for the ceremony.', 'arrangement', ['wedding'], [], ['blush', 'ivory', 'white'], ['rose', 'garden-rose', 'ruscus', 'gypsophila'], 1200],
  ['WED-AISLE', 'Aisle markers (set of 6)', 'Chair-end posies for the ceremony aisle.', 'arrangement', ['wedding'], [], ['ivory', 'white'], ['spray-rose', 'gypsophila'], 240],
  // Corporate
  ['CORP-LOBBY', 'Lobby statement arrangement', 'Large modern piece of cymbidium orchids, anthurium and magnolia leaves.', 'arrangement', ['corporate'], [], ['white', 'green', 'red'], ['cymbidium', 'anthurium', 'magnolia-leaf'], 225],
  ['CORP-DESK', 'Reception desk arrangement', 'Compact modern arrangement for a front desk.', 'arrangement', ['corporate'], [], ['white', 'green'], ['calla', 'ruscus'], 85],
  ['CORP-TABLE', 'Conference table centrepiece', 'Low, long arrangement that does not block sightlines.', 'arrangement', ['corporate'], [], ['white', 'green'], ['rose', 'lisianthus', 'ruscus'], 95],
  // Add-ons
  ['ADD-CHOC', 'Artisan chocolates', 'Box of 12 artisan chocolates.', 'addon', ['birthday', 'anniversary', 'romantic', 'get_well', 'corporate'], [], [], [], 25],
  ['ADD-VASE', 'Premium glass vase upgrade', 'Hand-blown glass vase.', 'addon', ['*'], [], [], [], 20],
  ['ADD-CARD', 'Premium keepsake card', 'Heavy card stock in a matching envelope.', 'addon', ['*'], [], [], [], 6],
  ['ADD-BALLOON-LATEX', '"Happy Birthday" latex balloon', 'Helium latex balloon.', 'addon', ['birthday'], ['balloon', 'latex', 'celebratory'], [], [], 8],
  ['ADD-BALLOON-FOIL', 'Foil balloon ("Get Well" or "Happy Birthday")', 'Hospital-safe foil balloon.', 'addon', ['get_well', 'birthday'], ['balloon'], [], [], 12],
  ['ADD-TEDDY', 'Plush teddy bear', 'Soft 30cm bear.', 'addon', ['get_well', 'birthday', 'romantic'], [], [], [], 22],
];

// [id, name, type, address, openHour, closeHour, rules]
type L = [string, string, string, string, number, number, object];
const LOCATIONS: L[] = [
  ['LOC-GREENLAWN', 'Greenlawn Funeral Home', 'funeral_home', '400 Cedar Ave', 7, 20, { notes: 'Chapel opens 1 hour before services. Ask for the funeral director on arrival.' }],
  ['LOC-RIVERSIDE', 'Riverside Memorial Chapel', 'funeral_home', '12 River Rd', 8, 18, { notes: 'Deliveries via the side entrance.' }],
  ['LOC-STJOHN', "St. John's Church", 'place_of_worship', '1 Church St', 8, 18, { notes: 'Ring the parish office bell.' }],
  ['LOC-MERCY', 'Mercy General Hospital', 'hospital', '900 Health Pkwy', 9, 20, { noFlowersWards: ['ICU', 'NICU', 'Oncology', 'Transplant'], noLatexBalloons: true, lowScentPreferred: true, notes: 'Deliveries go to the front desk; volunteers take them to the ward.' }],
  ['LOC-WILLOW', 'Willow Creek Estate', 'venue', '77 Willow Creek Ln', 8, 23, { notes: 'Setup access from 8:00 on the event day.' }],
  ['LOC-HARBOR', 'The Harbor Ballroom', 'venue', '5 Pier Plaza', 10, 23, { notes: 'Loading dock at the rear.' }],
  ['LOC-NORTHWIND', 'Northwind Labs HQ', 'office', '250 Market St, Floor 12', 8, 18, { notes: 'Sign in at security.' }],
];

// [id, name, phone, email, pets, allergies, preferences]
type C = [string, string, string, string | null, string[], string[], string | null];
const CUSTOMERS: C[] = [
  ['CUST-PRIYA', 'Priya Sharma', '555-0101', 'priya@example.com', ['cat'], [], 'Loves soft pastel colours.'],
  ['CUST-DANIEL', 'Daniel Okafor', '555-0102', 'daniel@example.com', [], ['pollen'], null],
  ['CUST-EMMA', 'Emma Clarke', '555-0103', 'emma@example.com', [], [], 'Getting married in 2027.'],
];

export function seed(db: Database.Database): void {
  const tx = db.transaction(() => {
    const f = db.prepare('INSERT INTO flowers VALUES (?,?,?,?,?,?,?)');
    for (const [id, name, colors, months, toxic, scent, pollen] of FLOWERS) {
      f.run(id, name, JSON.stringify(colors), JSON.stringify(months), JSON.stringify(toxic), scent ? 1 : 0, pollen ? 1 : 0);
    }
    const a = db.prepare('INSERT INTO arrangements VALUES (?,?,?,?,?,?,?,?,?)');
    for (const [id, name, desc, cat, occ, tags, colors, flowers, price] of ARRANGEMENTS) {
      a.run(id, name, desc, cat, JSON.stringify(occ), JSON.stringify(tags), JSON.stringify(colors), JSON.stringify(flowers), price * 100);
    }
    const l = db.prepare('INSERT INTO delivery_locations VALUES (?,?,?,?,?,?,?)');
    for (const [id, name, type, addr, open, close, rules] of LOCATIONS) l.run(id, name, type, addr, open, close, JSON.stringify(rules));
    const c = db.prepare('INSERT INTO customers VALUES (?,?,?,?,?,?,?)');
    for (const [id, name, phone, email, pets, allergies, prefs] of CUSTOMERS) {
      c.run(id, name, phone, email, JSON.stringify(pets), JSON.stringify(allergies), prefs);
    }
    // Two weddings already booked on 19 June 2027, so that date is at capacity.
    const b = db.prepare('INSERT INTO bookings VALUES (?,?,?,?,?,?,?,?,?)');
    for (const id of ['BK-SEED-W1', 'BK-SEED-W2']) {
      const order = {
        occasion: 'wedding', items: [{ arrangementId: 'WED-BRIDAL-CLASSIC', quantity: 1 }],
        deliveryDateTime: '2027-06-19T10:00', eventDateTime: '2027-06-19T15:00', locationId: 'LOC-WILLOW',
        address: null, ward: null, recipientName: 'Seed couple', cardMessage: null, recurringWeekly: null, specialInstructions: null,
      };
      b.run(id, 'CUST-EMMA', 'wedding', 'deposit_paid', JSON.stringify(order), '2027-06-19', 42_120, 12_636, '2026-11-01T10:00');
    }
  });
  tx();
}
