using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Splitato.Database;
using Splitato.Models.Database;
using WebPush;

namespace Splitato.Services;

public class PushService
{
    // If a user never opens or dismisses a notification, allow a new one after this time.
    private static readonly TimeSpan PendingTimeout = TimeSpan.FromHours(24);

    // Only deliver to the push services of the supported browsers, so clients cannot make the server call arbitrary hosts.
    private static readonly string[] AllowedHostSuffixes =
    [
        "googleapis.com",            // Chrome, Edge, Opera (FCM)
        "push.services.mozilla.com", // Firefox
        "notify.windows.com",        // Edge (WNS)
        "push.apple.com",            // Safari
    ];

    private readonly ILogger<PushService> _logger;
    private readonly IServiceScopeFactory _scopes;
    private readonly WebPushClient _client = new();
    private readonly VapidDetails _vapid;

    public string PublicKey => _vapid.PublicKey;

    public PushService(ILogger<PushService> logger, IServiceScopeFactory scopes)
    {
        _logger = logger;
        _scopes = scopes;
        _vapid = LoadVapid();
    }

    public static bool IsAllowedEndpoint(string? endpoint)
    {
        if(!Uri.TryCreate(endpoint, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            return false;
        var host = uri.Host.ToLowerInvariant();
        return AllowedHostSuffixes.Any(s => host == s || host.EndsWith("." + s));
    }

    private VapidDetails LoadVapid()
    {
        var cfg = Constants.C.Config.Vapid;
        var subject = cfg.Subject;
        if(string.IsNullOrWhiteSpace(subject))
        {
            var domain = Constants.C.Config.Domain;
            subject = domain.StartsWith("http") ? domain : $"https://{domain}";
        }

        var pub = cfg.PublicKey;
        var priv = cfg.PrivateKey;
        if(string.IsNullOrWhiteSpace(pub) || string.IsNullOrWhiteSpace(priv))
        {
            const string file = "vapid.json";
            if(File.Exists(file))
            {
                var keys = JsonSerializer.Deserialize<VapidKeys>(File.ReadAllText(file));
                pub = keys?.PublicKey;
                priv = keys?.PrivateKey;
            }
            if(string.IsNullOrWhiteSpace(pub) || string.IsNullOrWhiteSpace(priv))
            {
                _logger.LogInformation("Generating new VAPID keys in {file}", file);
                var generated = VapidHelper.GenerateVapidKeys();
                pub = generated.PublicKey;
                priv = generated.PrivateKey;
                File.WriteAllText(file, JsonSerializer.Serialize(new VapidKeys { PublicKey = pub, PrivateKey = priv }));
            }
        }
        return new VapidDetails(subject, pub, priv);
    }

    /// <summary>Notifies all devices subscribed to the given groups, except the device that made the change.</summary>
    public void NotifyGroupsChanged(IReadOnlyCollection<Guid> groupKeys, string? excludeEndpoint)
    {
        if(groupKeys.Count == 0)
            return;
        _ = Task.Run(async () =>
        {
            try
            {
                await SendAsync(groupKeys, excludeEndpoint);
            }
            catch(Exception e)
            {
                _logger.LogError(e, "Failed to send push notifications");
            }
        });
    }

    private async Task SendAsync(IReadOnlyCollection<Guid> groupKeys, string? excludeEndpoint)
    {
        using var scope = _scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var cutoff = DateTime.UtcNow - PendingTimeout;
        var subs = await db.GroupSubscriptions
            .Include(e => e.Device)
            .Where(e => groupKeys.Contains(e.GroupKey))
            .Where(e => e.Device.Endpoint != excludeEndpoint)
            .Where(e => e.NotifiedAt == null || e.NotifiedAt < cutoff)
            .ToListAsync();

        var gone = new HashSet<long>();
        foreach(var sub in subs)
        {
            if(gone.Contains(sub.PushDeviceId))
                continue;
            var device = sub.Device;
            var payload = JsonSerializer.Serialize(new { type = "groupChanged", groupKey = sub.GroupKey });
            try
            {
                await _client.SendNotificationAsync(
                    new WebPush.PushSubscription(device.Endpoint, device.P256dh, device.Auth),
                    payload,
                    _vapid
                );
                sub.NotifiedAt = DateTime.UtcNow;
            }
            catch(WebPushException e) when(e.StatusCode is System.Net.HttpStatusCode.Gone or System.Net.HttpStatusCode.NotFound)
            {
                gone.Add(device.Id);
            }
            catch(Exception e)
            {
                _logger.LogWarning(e, "Push to device {id} failed", device.Id);
            }
        }

        if(gone.Count > 0)
            await db.PushDevices.Where(e => gone.Contains(e.Id)).ExecuteDeleteAsync();
        await db.SaveChangesAsync();
    }

    private class VapidKeys
    {
        public string PublicKey { get; set; } = "";
        public string PrivateKey { get; set; } = "";
    }
}
