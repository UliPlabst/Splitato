using Splitato.Models.Database;

#nullable disable

namespace Splitato.Models.Api;

public class PushSubscriptionDTO
{
    public string Endpoint { get; set; }
    public string P256dh { get; set; }
    public string Auth { get; set; }
    public List<Guid> GroupKeys { get; set; } = [];
}

public class PushEndpointDTO
{
    public string Endpoint { get; set; }
}

public class PushAckDTO
{
    public string Endpoint { get; set; }
    public Guid? GroupKey { get; set; }
}

public class SaveGroupDTO
{
    public ExpenseGroup? New { get; set; }
    public ExpenseGroup? Old { get; set; }
}
