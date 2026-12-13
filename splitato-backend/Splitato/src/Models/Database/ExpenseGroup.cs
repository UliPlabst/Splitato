using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Splitato.Misc;

namespace Splitato.Models.Database;

#nullable disable

/// <summary>
/// A group of people sharing expenses. All user visible text (names, amounts, ...) is end-to-end encrypted,
/// the server only sees opaque strings, ids, states and timestamps.
/// </summary>
[Index(nameof(Key), IsUnique = true)]
public class ExpenseGroup
{
    [Key, JsonIgnore]
    public long Id { get; set; }
    public Guid Key { get; set; }
    /// <summary>Encrypted.</summary>
    public string Name { get; set; }
    /// <summary>Encrypted currency symbol, e.g. "€".</summary>
    public string Currency { get; set; }
    /// <summary>Encrypted.</summary>
    public string CreatedBy { get; set; }
    public DateTime Created { get; set; }      = DateTime.UtcNow;
    public DateTime LastModified { get; set; } = DateTime.UtcNow;
    /// <summary>Encrypted.</summary>
    public string LastModifiedBy { get; set; }
    /// <summary>The group key, encrypted with the master key that only lives on user devices.</summary>
    public string EncryptedKey { get; set; }

    public long RowVersion { get; set; } = 1;

    public virtual List<Member> Members { get; set; } = [];
    public virtual List<Expense> Expenses { get; set; } = [];

    public static void ConfigureModel(ModelBuilder mb)
    {
        var b = mb.Entity<ExpenseGroup>();
        b.Property(e => e.RowVersion)
            .IsConcurrencyToken();
        b.HasMany(e => e.Members)
            .WithOne(e => e.Group)
            .HasForeignKey(e => e.GroupId)
            .HasPrincipalKey(e => e.Id)
            .OnDelete(DeleteBehavior.Cascade);
        b.HasMany(e => e.Expenses)
            .WithOne(e => e.Group)
            .HasForeignKey(e => e.GroupId)
            .HasPrincipalKey(e => e.Id)
            .OnDelete(DeleteBehavior.Cascade);
    }

    private void Order()
    {
        Members  = Members.OrderBy(e => e.CreatedAt).ThenBy(e => e.Key).ToList();
        Expenses = Expenses.OrderByDescending(e => e.CreatedAt).ThenBy(e => e.Key).ToList();
    }

    /// <summary>
    /// Three way merge of the client's change (old -> new) into the persisted group.
    /// Entries are never removed on the server, they are only flagged as deleted so that nothing is lost by a merge.
    /// If the same entry was changed concurrently, the change that is synced last wins.
    /// </summary>
    public void Merge(ExpenseGroup @new, ExpenseGroup old, InvocationContext context)
    {
        if(@new.Key != Key)
            throw new ArgumentException("Cannot merge groups with different IDs");

        var helper = new ThreeWayMergeHelper<ExpenseGroup>(this, @new, old);
        var groupChanged = false;

        groupChanged |= helper.Update(static e => e.Name, static (o, n) => o.Name = n);
        groupChanged |= helper.Update(static e => e.Currency, static (o, n) => o.Currency = n);

        groupChanged |= helper.UpdateList(
            static e => e.Members,
            static e => e.Key,
            onUpdate: h =>
            {
                var changed = h.Update(
                    static e => (e.Name, e.State),
                    (o, n) =>
                    {
                        o.Name = n.Name;
                        o.State = n.State;
                        o.LastModified = context.InvocationTime;
                    }
                );
                return changed;
            },
            onAdd: (l, e) =>
            {
                e.LastModified = context.InvocationTime;
                // Drop a group reference left over from an earlier, failed save attempt (see ApiController.SaveWithRetry)
                e.Group = null;
                l.Add(e);
                return true;
            },
            // Members missing from the client's list were added by others
            onRemove: static (l, e) => false
        );

        groupChanged |= helper.UpdateList(
            static e => e.Expenses,
            static e => e.Key,
            onUpdate: h =>
            {
                var changed = h.Update(
                    static e => (e.Data, e.State),
                    (o, n) =>
                    {
                        o.Data = n.Data;
                        o.LastModifiedBy = h.New.LastModifiedBy;
                        // Only touch DeletedAt/DeletedBy when the state actually changes, so editing a deleted expense keeps its deletion time
                        if(o.State != n.State)
                            o.SetState(n.State, context, h.New.DeletedBy);
                        o.LastModified = context.InvocationTime;
                    }
                );
                return changed;
            },
            onAdd: (l, e) =>
            {
                e.LastModified = context.InvocationTime;
                if(e.State == EntryState.Deleted)
                    e.DeletedAt ??= context.InvocationTime;
                e.Group = null;
                e.AddOnly = false;
                l.Add(e);
                return true;
            },
            // Expenses missing from the client's list were added by others
            onRemove: static (l, e) => false,
            keepPersistedOnReAdd: static e => e.AddOnly
        );

        if(groupChanged)
            LastModified = context.InvocationTime;
        Order();
    }

    public void OrderEntries() => Order();
}

/// <summary>
/// Remembers the key of a deleted group, so that a device that still has a copy cannot recreate it by saving.
/// Only the key is kept, all data of the group is removed.
/// </summary>
[Index(nameof(Key), IsUnique = true)]
public class DeletedGroup
{
    [Key]
    public long Id { get; set; }
    public Guid Key { get; set; }
    public DateTime DeletedAt { get; set; } = DateTime.UtcNow;
}

public enum EntryState
{
    Active,
    Deleted
}

/// <summary>A participant of a group. This is only a name, there are no accounts.</summary>
[Index(nameof(Key), IsUnique = true)]
public class Member
{
    [Key, JsonIgnore]
    public long Id { get; set; }
    public Guid Key { get; set; }
    /// <summary>Encrypted.</summary>
    public string Name { get; set; }
    public EntryState State { get; set; }
    public DateTime CreatedAt { get; set; }    = DateTime.UtcNow;
    public DateTime LastModified { get; set; } = DateTime.UtcNow;

    public long GroupId { get; set; }
    [JsonIgnore]
    public virtual ExpenseGroup Group { get; set; }
}

/// <summary>
/// An expense or a payment between two members.
/// The whole content (description, amount, date, payer, split, ...) is a single encrypted blob in <see cref="Data"/>.
/// </summary>
[Index(nameof(Key), IsUnique = true)]
public class Expense
{
    [Key, JsonIgnore]
    public long Id { get; set; }
    public Guid Key { get; set; }
    /// <summary>Encrypted JSON.</summary>
    public string Data { get; set; }
    public EntryState State { get; set; }
    public DateTime CreatedAt { get; set; }    = DateTime.UtcNow;
    /// <summary>Encrypted.</summary>
    public string CreatedBy { get; set; }
    public DateTime LastModified { get; set; } = DateTime.UtcNow;
    /// <summary>Encrypted.</summary>
    public string LastModifiedBy { get; set; }
    public DateTime? DeletedAt { get; set; }
    /// <summary>Encrypted.</summary>
    public string DeletedBy { get; set; }

    /// <summary>
    /// Only sent by clients, never stored: the expense is to be added only if it does not exist yet.
    /// Set on copies of repeating expenses, which every device creates with the same key. If another device
    /// created it first, its version (and any change made to it since) is kept instead of being overwritten.
    /// </summary>
    [NotMapped, JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public bool AddOnly { get; set; }

    public long GroupId { get; set; }
    [JsonIgnore]
    public virtual ExpenseGroup Group { get; set; }

    public void SetState(EntryState state, InvocationContext context, string deletedBy)
    {
        if(state == EntryState.Deleted)
        {
            DeletedAt = context.InvocationTime;
            DeletedBy = deletedBy;
        }
        else
        {
            DeletedAt = null;
            DeletedBy = null;
        }
        State = state;
    }
}
