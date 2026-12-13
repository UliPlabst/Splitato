using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;

namespace Splitato.Models.Database;

#nullable disable

/// <summary>A browser/device push subscription (Web Push, works for Chrome, Firefox, Edge and Safari).</summary>
[Index(nameof(Endpoint), IsUnique = true)]
public class PushDevice
{
    [Key, JsonIgnore]
    public long Id { get; set; }
    public string Endpoint { get; set; }
    public string P256dh { get; set; }
    public string Auth { get; set; }
    public DateTime Created { get; set; } = DateTime.UtcNow;

    public virtual List<GroupSubscription> Subscriptions { get; set; } = [];

    public static void ConfigureModel(ModelBuilder mb)
    {
        mb.Entity<PushDevice>()
            .HasMany(e => e.Subscriptions)
            .WithOne(e => e.Device)
            .HasForeignKey(e => e.PushDeviceId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

/// <summary>A device's subscription to changes of one group.</summary>
[Index(nameof(PushDeviceId), nameof(GroupKey), IsUnique = true)]
[Index(nameof(GroupKey))]
public class GroupSubscription
{
    [Key, JsonIgnore]
    public long Id { get; set; }
    public long PushDeviceId { get; set; }
    public virtual PushDevice Device { get; set; }
    public Guid GroupKey { get; set; }

    /// <summary>
    /// Set when a notification was sent and cleared when the user has seen it (opened or dismissed it).
    /// While set no further notification is sent for this group, so unseen changes do not pile up.
    /// </summary>
    public DateTime? NotifiedAt { get; set; }
}
