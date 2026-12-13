using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Splitato.Migrations
{
    /// <inheritdoc />
    public partial class DeletedGroups : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "DeletedGroups",
                columns: table => new
                {
                    Id = table.Column<long>(type: "INTEGER", nullable: false)
                        .Annotation("Sqlite:Autoincrement", true),
                    Key = table.Column<Guid>(type: "TEXT", nullable: false),
                    DeletedAt = table.Column<DateTime>(type: "TEXT", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_DeletedGroups", x => x.Id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_DeletedGroups_Key",
                table: "DeletedGroups",
                column: "Key",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "DeletedGroups");
        }
    }
}
