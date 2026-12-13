using System.Reflection;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using Splitato.Models;
using Splitato.Models.Database;


namespace Splitato.Database;

public class AppDbContext: DbContext
{
    #nullable disable
    public DbSet<ExpenseGroup> Groups { get; set; }
    public DbSet<PushDevice> PushDevices { get; set; }
    public DbSet<GroupSubscription> GroupSubscriptions { get; set; }
    public DbSet<DeletedGroup> DeletedGroups { get; set; }
    
    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        var dir = Environment.CurrentDirectory;
        optionsBuilder.UseSqlite($"Data Source={dir}/splitato.db");
        base.OnConfiguring(optionsBuilder);
    }

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        base.ConfigureConventions(configurationBuilder);
        // All dates are stored in UTC, but SQLite does not keep DateTime.Kind: without this, dates read back are
        // "Unspecified" and are serialized without "Z", so browsers take them for local time.
        configurationBuilder.Properties<DateTime>().HaveConversion<UtcDateTimeConverter>();
        configurationBuilder.Properties<DateTime?>().HaveConversion<UtcDateTimeConverter>();
    }

    private class UtcDateTimeConverter() : ValueConverter<DateTime, DateTime>(
        // Dates without a kind (e.g. sent by a client without "Z") are taken as UTC, like all stored dates
        v => v.Kind == DateTimeKind.Local ? v.ToUniversalTime() : DateTime.SpecifyKind(v, DateTimeKind.Utc),
        v => DateTime.SpecifyKind(v, DateTimeKind.Utc)
    );

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);
        foreach(var e in ModelTypes())
        {
            e.GetMethod("ConfigureModel", BindingFlags.Public | BindingFlags.Static)
                ?.Invoke(null, [modelBuilder]);
        }
    }
    
    public static IEnumerable<Type> ModelTypes() 
    {
        yield return typeof(ExpenseGroup);
        yield return typeof(PushDevice);
    }

    
}