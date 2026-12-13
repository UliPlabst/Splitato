using System.Net;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.EntityFrameworkCore;
using Splitato.Database;
using Splitato.Misc;

namespace Splitato;

public class Program
{
    public static async Task Main(string[] args)
    {
        var builder = WebApplication.CreateBuilder(args);

        // Add services to the container.
        
        var configFile = "config.json";
        if(!File.Exists(configFile))
            throw new Exception("Config file not found");
            
        Constants.C.Config = System.Text.Json.JsonSerializer.Deserialize<Config>(File.ReadAllText(configFile))
            ?? throw new Exception("Could not parse config");

        var services = builder.Services;
        services
            .AddControllers(cfg => {
                cfg.Filters.Add<GlobalActionFilter>();
            })
            .AddJsonOptions(options =>
            {
                options.JsonSerializerOptions.Converters.Add(new Json.ExceptionJsonConverterFactory());
                options.JsonSerializerOptions.PropertyNamingPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
                // options.JsonSerializerOptions.DictionaryKeyPolicy = System.Text.Json.JsonNamingPolicy.CamelCase;
                // options.JsonSerializerOptions.PropertyNameCaseInsensitive = true;
            });
        services.AddDbContext<AppDbContext>();
        services.AddSingleton<Splitato.Services.PushService>();
        // The app listens on localhost behind a reverse proxy: take the client IP from X-Forwarded-For,
        // otherwise every request comes from the proxy and all users share one rate limit.
        // Only loopback proxies are trusted (the default KnownProxies).
        services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        });
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.AddPolicy(
                Constants.RATELIMIT_POLICY, 
                context => RateLimitPartition.GetTokenBucketLimiter(
                    partitionKey: context.Connection.RemoteIpAddress?.ToString(),
                    factory: key => new TokenBucketRateLimiterOptions
                    {
                        TokenLimit           = 10, 
                        ReplenishmentPeriod  = TimeSpan.FromSeconds(15), 
                        TokensPerPeriod      = 10,
                        QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
                        QueueLimit           = 1 
                    }
                )
            );
        });
        
        services.AddCors(options => {
            options.AddDefaultPolicy(builder => {
                // Domain may be configured with or without scheme (e.g. "localhost:4200")
                var domain = Constants.C.Config.Domain.TrimEnd('/');
                var origins = domain.StartsWith("http://") || domain.StartsWith("https://")
                    ? new[] { domain }
                    : new[] { $"https://{domain}", $"http://{domain}" };
                builder.WithOrigins(origins)
                    .AllowAnyHeader()
                    .AllowAnyMethod();
            });
        });
        
        services.Configure<KestrelServerOptions>(static opts => {
           opts.Listen(
               IPAddress.Parse(Constants.C.Config.IpAddress), 
               Constants.C.Config.Port
           );
        });
        
        var app = builder.Build();
        
        using(var scope = app.Services.CreateScope())
        {
            var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();
            logger.LogInformation("Applying database migrations...");
            var dbContext = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await dbContext.Database.MigrateAsync();
        }

        app.UseForwardedHeaders();
        app.UseCors();
        app.UseRateLimiter();
        app.MapControllers();

        app.Run();
    }
}
