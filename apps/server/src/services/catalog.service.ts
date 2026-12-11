import { ProductModel } from '../models/index.js';

export interface ProductView {
  id: string;
  sku: string;
  name: string;
  category: string;
  colors: string[];
  occasions: string[];
  price: number;
  stock: number;
}

export interface CatalogQuery {
  query?: string;
  occasion?: string;
  color?: string;
  maxPrice?: number;
  limit?: number;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

function toView(p: {
  _id: unknown;
  sku: string;
  name: string;
  category: string;
  colors: string[];
  occasions: string[];
  price: number;
  stock: number;
}): ProductView {
  return {
    id: String(p._id),
    sku: p.sku,
    name: p.name,
    category: p.category,
    colors: p.colors,
    occasions: p.occasions,
    price: p.price,
    stock: p.stock,
  };
}

export class CatalogService {
  /** Search in-stock products. Results are scored by how many query words match. */
  async search(q: CatalogQuery): Promise<ProductView[]> {
    const filter: Record<string, unknown> = { stock: { $gt: 0 } };
    if (q.maxPrice) filter.price = { $lte: q.maxPrice };
    if (q.occasion) filter.occasions = new RegExp(`^${escapeRe(q.occasion)}$`, 'i');
    if (q.color) filter.colors = new RegExp(`^${escapeRe(q.color)}$`, 'i');

    const docs = await ProductModel.find(filter).lean();
    const qWords = words(q.query ?? '');
    const scored = docs.map((d) => {
      const hay = words([d.name, d.category, ...d.colors, ...d.occasions].join(' '));
      const score = qWords.filter((w) => hay.some((h) => h.startsWith(w) || w.startsWith(h))).length;
      return { d, score };
    });
    const filtered = qWords.length ? scored.filter((s) => s.score > 0) : scored;
    filtered.sort((a, b) => b.score - a.score || a.d.price - b.d.price);
    return filtered.slice(0, q.limit ?? 5).map((s) => toView(s.d));
  }

  /**
   * Resolve free text ("red roses") to exactly one product, or report ambiguity / no match.
   * Out-of-stock products are included so the caller can report them accurately.
   */
  async resolve(
    text: string,
  ): Promise<
    | { status: 'found'; product: ProductView }
    | { status: 'ambiguous'; candidates: ProductView[] }
    | { status: 'none' }
  > {
    const qWords = words(text);
    if (!qWords.length) return { status: 'none' };
    const docs = await ProductModel.find({}).lean();
    const scored = docs
      .map((d) => {
        const hay = words([d.name, d.category, ...d.colors].join(' '));
        const score = qWords.filter((w) => hay.some((h) => h.startsWith(w) || w.startsWith(h))).length;
        return { d, score };
      })
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score);
    const top = scored[0];
    if (!top) return { status: 'none' };
    const tied = scored.filter((s) => s.score === top.score);
    if (tied.length > 1) return { status: 'ambiguous', candidates: tied.slice(0, 5).map((s) => toView(s.d)) };
    return { status: 'found', product: toView(top.d) };
  }
}
