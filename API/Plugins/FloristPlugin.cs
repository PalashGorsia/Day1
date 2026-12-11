using System.ComponentModel;
using System.Text.Json;
using AgenticAi.Api.Models;
using AgenticAi.Api.Services;
using Microsoft.SemanticKernel;

namespace AgenticAi.Api.Plugins;

public class FloristPlugin
{
    private readonly MockDatabase _db;

    public FloristPlugin(MockDatabase db)
    {
        _db = db;
    }

    [KernelFunction("browse_flower_catalog")]
    [Description("Browse available bouquets, prices, and live stock optionally filtered by occasion or category.")]
    public string BrowseFlowerCatalog(
        [Description("Occasion or category like Romantic, Cheerful, Celebration, Sympathy")] string? category = null)
    {
        lock (_db.SyncLock)
        {
            var items = _db.FlowerCatalog.Where(f =>
                string.IsNullOrWhiteSpace(category) ||
                f.Category.Contains(category, StringComparison.OrdinalIgnoreCase)
            ).ToList();

            return JsonSerializer.Serialize(new
            {
                count = items.Count,
                bouquets = items
            });
        }
    }

    [KernelFunction("check_delivery_availability")]
    [Description("Check whether flower delivery is available on a requested date (YYYY-MM-DD) and area.")]
    public string CheckDeliveryAvailability(
        [Description("Requested delivery date in YYYY-MM-DD format")] string deliveryDate,
        [Description("City, neighborhood, or postal code")] string? zipOrArea = null)
    {
        var parsed = DateTime.TryParse(deliveryDate, out var dt);
        var isSunday = parsed && dt.DayOfWeek == DayOfWeek.Sunday;

        return JsonSerializer.Serialize(new
        {
            deliveryDate,
            area = string.IsNullOrWhiteSpace(zipOrArea) ? "Standard Local Zone" : zipOrArea,
            available = !isSunday,
            note = isSunday
                ? "Sunday deliveries are closed; Monday-Saturday slots are open."
                : "Delivery slots open (Morning 9 AM-1 PM or Afternoon 2 PM-6 PM)."
        });
    }

    [KernelFunction("place_flower_order")]
    [Description("Create and confirm a florist bouquet order after collecting required customer and delivery details.")]
    public string PlaceFlowerOrder(
        [Description("Name of the person placing the order")] string customerName,
        [Description("Name of the flower recipient")] string recipientName,
        [Description("Bouquet name or product ID (e.g. Velvet Red Roses or FLW-201)")] string bouquetNameOrId,
        [Description("Full delivery street address")] string deliveryAddress,
        [Description("Delivery date in YYYY-MM-DD format")] string deliveryDate,
        [Description("Number of bouquets (default 1)")] int quantity = 1,
        [Description("Optional gift note message")] string? cardMessage = "Warm wishes!")
    {
        lock (_db.SyncLock)
        {
            var flower = _db.FlowerCatalog.FirstOrDefault(f =>
                f.Id.Equals(bouquetNameOrId, StringComparison.OrdinalIgnoreCase) ||
                f.Name.Contains(bouquetNameOrId, StringComparison.OrdinalIgnoreCase));

            if (flower is null)
                return JsonSerializer.Serialize(new { success = false, error = $"Bouquet \"{bouquetNameOrId}\" was not found in the catalog." });

            if (flower.Stock < quantity)
                return JsonSerializer.Serialize(new { success = false, error = $"Only {flower.Stock} left in stock for {flower.Name}." });

            flower.Stock -= quantity;
            var order = new FloristOrder
            {
                OrderId = $"ORD-{5000 + _db.FlowerOrders.Count + 1}",
                CustomerName = customerName,
                RecipientName = recipientName,
                BouquetName = flower.Name,
                Quantity = quantity,
                TotalPrice = flower.Price * quantity,
                DeliveryAddress = deliveryAddress,
                DeliveryDate = deliveryDate,
                CardMessage = string.IsNullOrWhiteSpace(cardMessage) ? "Warm wishes!" : cardMessage,
                Status = "Order Placed"
            };
            _db.FlowerOrders.Add(order);

            return JsonSerializer.Serialize(new
            {
                success = true,
                order
            });
        }
    }

    [KernelFunction("track_flower_order")]
    [Description("Track an existing florist order by orderId (e.g. ORD-5001) or customerName.")]
    public string TrackFlowerOrder(
        [Description("Order ID like ORD-5001")] string? orderId = null,
        [Description("Customer name")] string? customerName = null)
    {
        lock (_db.SyncLock)
        {
            var matches = _db.FlowerOrders.Where(o =>
                (!string.IsNullOrWhiteSpace(orderId) && o.OrderId.Equals(orderId, StringComparison.OrdinalIgnoreCase)) ||
                (!string.IsNullOrWhiteSpace(customerName) && o.CustomerName.Contains(customerName, StringComparison.OrdinalIgnoreCase))
            ).ToList();

            return JsonSerializer.Serialize(new
            {
                found = matches.Count > 0,
                orders = matches
            });
        }
    }
}
