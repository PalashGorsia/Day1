namespace BookingAgent.Api.Domain;

public record FlowerProduct(string Id, string Name, string Description, decimal Price, string[] Occasions, bool InStock);

public record OrderLine(string ProductId, string ProductName, int Quantity, decimal UnitPrice);

public record FlowerOrder(
    string Id,
    List<OrderLine> Lines,
    decimal Total,
    string CustomerName,
    string CustomerPhone,
    string DeliveryAddress,
    DateOnly DeliveryDate,
    string? CardMessage,
    string Status);

/// <summary>
/// In-memory florist order system. Replace with your real shop database / API.
/// </summary>
public class FloristService
{
    private readonly List<FlowerProduct> catalog =
    [
        new("F-01", "Classic Red Roses", "A dozen long-stem red roses", 49.99m, ["anniversary", "romance", "valentine"], true),
        new("F-02", "Sunny Sunflowers", "Bouquet of 8 sunflowers", 34.50m, ["birthday", "get well", "thank you"], true),
        new("F-03", "White Lily Elegance", "White lilies with eucalyptus", 44.00m, ["sympathy", "wedding"], true),
        new("F-04", "Spring Tulip Mix", "15 mixed-colour tulips", 29.99m, ["birthday", "mother's day", "thank you"], true),
        new("F-05", "Orchid in Pot", "Live white phalaenopsis orchid", 39.00m, ["housewarming", "get well", "corporate"], false),
        new("F-06", "Luxury Mixed Bouquet", "Roses, peonies and hydrangeas", 89.00m, ["anniversary", "wedding", "birthday"], true),
    ];

    private readonly List<FlowerOrder> orders = [];
    private readonly Lock gate = new();
    private int nextId = 9001;

    public IReadOnlyList<FlowerProduct> ListProducts(string? occasion)
    {
        if (string.IsNullOrWhiteSpace(occasion))
        {
            return catalog;
        }

        return catalog
            .Where(p => p.Occasions.Any(o => o.Contains(occasion, StringComparison.OrdinalIgnoreCase)))
            .ToList();
    }

    public FlowerOrder PlaceOrder(
        IReadOnlyList<(string ProductId, int Quantity)> items,
        string customerName,
        string customerPhone,
        string deliveryAddress,
        DateOnly deliveryDate,
        string? cardMessage)
    {
        if (items.Count == 0)
        {
            throw new InvalidOperationException("An order needs at least one item.");
        }

        if (deliveryDate < DateOnly.FromDateTime(DateTime.Today))
        {
            throw new InvalidOperationException("Delivery date cannot be in the past.");
        }

        var lines = new List<OrderLine>();
        foreach (var (productId, quantity) in items)
        {
            var product = catalog.FirstOrDefault(p => p.Id.Equals(productId, StringComparison.OrdinalIgnoreCase))
                ?? throw new InvalidOperationException($"No product with id '{productId}'.");
            if (!product.InStock)
            {
                throw new InvalidOperationException($"'{product.Name}' is out of stock.");
            }

            if (quantity < 1)
            {
                throw new InvalidOperationException("Quantity must be at least 1.");
            }

            lines.Add(new OrderLine(product.Id, product.Name, quantity, product.Price));
        }

        lock (gate)
        {
            var order = new FlowerOrder(
                $"ORD-{nextId++}",
                lines,
                lines.Sum(l => l.UnitPrice * l.Quantity),
                customerName,
                customerPhone,
                deliveryAddress,
                deliveryDate,
                cardMessage,
                "Confirmed");
            orders.Add(order);
            return order;
        }
    }

    public FlowerOrder? GetOrder(string orderId)
    {
        lock (gate)
        {
            return orders.FirstOrDefault(o => o.Id.Equals(orderId, StringComparison.OrdinalIgnoreCase));
        }
    }

    public IReadOnlyList<FlowerOrder> All()
    {
        lock (gate)
        {
            return orders.ToList();
        }
    }
}
