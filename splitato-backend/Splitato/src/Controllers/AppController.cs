using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Splitato.Database;
using Splitato.Misc;
using Splitato.Models.Api;
using Splitato.Models.Database;
using Splitato.Services;

namespace Splitato.Controllers;

public class ApiController(
    ILogger<ApiController> _logger,
    AppDbContext _db,
    PushService _push
): Controller
{
    private IQueryable<ExpenseGroup> Groups => _db.Groups
        .Include(e => e.Members)
        .Include(e => e.Expenses)
        .AsSplitQuery();

    [HttpGet("api/v1/group/{id}")]
    [EnableRateLimiting(Constants.RATELIMIT_POLICY)]
    public async Task<ExpenseGroup> GetGroup(Guid id)
    {
        var group = await Groups.FirstOrDefaultAsync(e => e.Key == id)
            ?? throw ApiError.NotFound();
        group.OrderEntries();
        return group;
    }

    [HttpDelete("api/v1/group/{id}")]
    [EnableRateLimiting(Constants.RATELIMIT_POLICY)]
    public async Task<ExpenseGroup> DeleteGroup(Guid id)
    {
        var group = await Groups.FirstOrDefaultAsync(e => e.Key == id)
            ?? throw ApiError.NotFound();
        _db.Groups.Remove(group);
        // Remember the key, so devices that still have a copy cannot recreate the group by saving it
        _db.DeletedGroups.Add(new DeletedGroup { Key = id });
        await _db.GroupSubscriptions.Where(e => e.GroupKey == id).ExecuteDeleteAsync();
        await _db.SaveChangesAsync();
        return group;
    }

    [HttpPost("api/v1/group/{id}")]
    [EnableRateLimiting(Constants.RATELIMIT_POLICY)]
    public async Task<ExpenseGroup> SaveGroup(Guid id, [FromBody] SaveGroupDTO dto)
    {
        var changed = new HashSet<Guid>();
        var result = await SaveWithRetry(async () =>
        {
            changed.Clear();
            var existing = await Groups.FirstOrDefaultAsync(e => e.Key == id);
            var deleted = existing == null && await _db.DeletedGroups.AnyAsync(e => e.Key == id);
            return UpdateGroup(id, dto, existing, deleted, changed);
        });
        _push.NotifyGroupsChanged(changed, PushEndpoint);
        return result;
    }

    private const int MaxSaveAttempts = 3;

    /// <summary>
    /// Runs the merge and saves it. If another request changed the same group in between (row version conflict,
    /// or both added the same entry), the merge is redone on the fresh state instead of failing.
    /// </summary>
    private async Task<T> SaveWithRetry<T>(Func<Task<T>> merge)
    {
        for(var attempt = 1; ; attempt++)
        {
            var result = await merge();
            try
            {
                await _db.SaveChangesAsync();
                return result;
            }
            catch(DbUpdateException e) when(attempt < MaxSaveAttempts)
            {
                _logger.LogInformation(e, "Conflicting save, retrying (attempt {attempt})", attempt);
                _db.ChangeTracker.Clear();
            }
        }
    }

    /// <summary>The push endpoint of the device making the request, so it is not notified about its own changes.</summary>
    private string? PushEndpoint => Request.Headers["X-Push-Endpoint"].FirstOrDefault();

    private ExpenseGroup UpdateGroup(Guid id, SaveGroupDTO dto, ExpenseGroup? existing, bool deleted, ISet<Guid> changed)
    {
        var @new = dto.New;
        var old = dto.Old;

        Guid?[] ids = [
            id,
            existing?.Key,
            dto.New?.Key,
            dto.Old?.Key
        ];
        if(ids.Where(e => e.HasValue).Distinct().Count() != 1)
            throw new ApiError(ErrorCode.BadRequest, "Group ids do not match");

        if(existing == null && deleted)
            throw new ApiError(ErrorCode.GroupDeleted, "This group was deleted.");

        if(@new == null)
            return existing ?? throw new ApiError(ErrorCode.BadRequest, "No new group provided");

        var context = new InvocationContext();

        ExpenseGroup result;
        if(existing == null)
        {
            @new.Created      = DateTime.UtcNow;
            @new.LastModified = DateTime.UtcNow;
            _db.Groups.Add(@new);
            result = @new;
        }
        else
        {
            var lastModified = existing.LastModified;
            // Without an old version the client never got a response from the server for this group
            // (e.g. the response to creating it was lost): its version wins wherever it differs.
            existing.Merge(@new, old ?? existing, context);
            result = existing;
            if(existing.LastModified != lastModified)
                changed.Add(existing.Key);
        }

        result.RowVersion++;
        return result;
    }

    [HttpPost("api/v1/groups/sync")]
    [EnableRateLimiting(Constants.RATELIMIT_POLICY)]
    public async Task<Dictionary<Guid, ExpenseGroup>> Sync([FromBody] Dictionary<Guid, SaveGroupDTO> dtos)
    {
        var ids = dtos.Keys.ToList();
        var changed = new HashSet<Guid>();
        var res = await SaveWithRetry(async () =>
        {
            changed.Clear();
            var existingGroups = await Groups
                .Where(e => ids.Contains(e.Key))
                .ToDictionaryAsync(e => e.Key, e => e);
            var deleted = (await _db.DeletedGroups
                .Where(e => ids.Contains(e.Key))
                .Select(e => e.Key)
                .ToListAsync()).ToHashSet();
            // Deleted groups are left out of the result instead of failing the whole sync
            return dtos
                .Where(pair => existingGroups.ContainsKey(pair.Key) || !deleted.Contains(pair.Key))
                .ToDictionary(
                    pair => pair.Key,
                    pair => UpdateGroup(pair.Key, pair.Value, existingGroups.GetValueOrDefault(pair.Key), false, changed)
                );
        });
        _push.NotifyGroupsChanged(changed, PushEndpoint);
        return res;
    }

    [HttpGet("api/monitor")]
    public IActionResult Monitor() => Ok();
}
