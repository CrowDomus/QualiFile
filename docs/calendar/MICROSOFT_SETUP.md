# Microsoft calendar setup

QualiFile offers two connection modes from the local Python service. An **ICS subscription** reads a published Outlook calendar without an Entra registration. An **Outlook connection** uses Microsoft Graph and can optionally edit events when the organization permits it. Both modes use the same calendar page and can be combined. A desktop Outlook installation is not required.

Local QualiFile calendars are also available without either connection mode. They store tasks and events in the active application's profile and work offline. Their entries can contain notes, multiple document links and one optional project. Local entries are never uploaded to Outlook and do not send invitations. You can add multiple local calendars independently of your remote connections.

## Published Outlook calendars through ICS

1. In Outlook on the web, open Settings, Calendar, Shared calendars, then Publish a calendar.
2. Select the calendar and the detail level permitted by the organization. Publishing generates HTML and ICS links. Use the ICS link for QualiFile.
3. In QualiFile, open Calendar, Calendars, then ICS subscription. Enter a recognizable name, the private ICS link and the calendar's time zone for events that do not specify one.
4. Add the subscription, wait for its synchronization status and check a known event and its time.
5. Add the second calendar separately. Use names and local colors to distinguish them.

ICS subscriptions are always read-only. Edit meetings and send replies in Outlook. QualiFile can maintain local notes, project associations, document links and colors without changing the published feed. Background updates require the QualiFile service and internet access, and are periodic rather than immediate. Microsoft controls the published date range and detail level, so the subscription can only display information included in that feed.

Treat the complete ICS link as a secret. Anyone holding it can read the published details. QualiFile protects stored links with Windows encryption and does not return them in API responses. Connection settings allow replacing a revoked link. A failed download or invalid response preserves the previous cached events and reports the error. Removing the subscription from QualiFile does not unpublish the calendar in Outlook.

This mode accepts HTTPS Outlook publication URLs on the supported Microsoft hosts. It does not fetch arbitrary websites or local network addresses. If publication is disabled by organization policy, ask the administrator for an approved connection rather than changing security settings.

## Application registration

An administrator or an authorized developer must register a public desktop application in Microsoft Entra. Use an organization-owned registration for distribution within a company.

1. In Microsoft Entra, create an application registration for accounts in any organizational directory. QualiFile uses the organizations authority, so this multitenant setting is required even if both professional accounts belong to one organization. Each organization can still restrict user consent.
2. Add the **Mobile and desktop applications** platform with a `http://localhost` redirect URI for the interactive desktop flow. Do not register this as a web application requiring a client secret.
3. Use delegated Microsoft Graph permissions. Initial calendar consultation requires `Calendars.Read`. Writing is optional and requests `Calendars.ReadWrite` when the user enables **Allow changes in Outlook**.
4. Category access is separate. Listing Outlook categories uses `MailboxSettings.Read`, and creating categories requires `MailboxSettings.ReadWrite`. Do not grant application-wide mailbox access for this desktop integration.
5. Obtain any administrator consent required by each organization. Copy the application client ID into QualiFile's calendar settings. The client ID is not a secret.

Do not create, embed or distribute a client secret. MSAL handles interactive authentication with PKCE. A Microsoft password, MFA response or consent decision is entered only in the Microsoft sign-in window.

The exact acceptance of the registration and permissions depends on the organizations involved. Lack of permission to write is supported. Lack of permission to read prevents synchronization for that account and must be resolved with its administrator.

## First connection and permission checks

- Connect the first account, check its displayed identity and load its calendars.
- Connect the second account explicitly. Confirm that Microsoft did not reuse the first account accidentally.
- Keep both accounts in consultation mode initially. Confirm that event creation, editing, responses and cancellation cannot send changes.
- Change one test event in Outlook and refresh QualiFile. Verify the reverse direction only after writing has been enabled and approved.
- If permitted, use a dedicated test calendar and test invitations only between consenting test accounts. Verify creation, updates, one recurring occurrence, a complete series, replies and cancellation.
- Disable writing again and verify that the backend refuses further writes. An administrator's permission refusal must leave readable calendars usable.

The automated tests use isolated fixtures and simulated Microsoft responses. They cannot establish that a particular tenant has granted access. Record real account verification separately after interactive sign-in.

## Privacy and portable operation

Calendar connections are scoped to a QualiFile profile, with a local context when no profile is selected. Calendar records and personal preparation metadata use the application's internal SQLite database. Personal notes, project links, local file links and local colors are not included in Microsoft invitation bodies.

Authentication tokens and private ICS links use encrypted persistence bound to the current Windows user. They must never be copied into source control, diagnostics, screenshots, tutorial assets or release packages. A portable application copied to a different computer or Windows user requires authentication or entry of the private ICS links again. Calendar records contain provider identity and public display metadata, never the private links.

Cached information remains usable when disconnected from the internet. Drafts remain local until the user explicitly sends them. QualiFile's service must be running for background synchronization. No Windows service installation or external webhook endpoint is required.

## Troubleshooting

When running DEV from Python, use the same virtual environment to install `python -m pip install -r requirements.txt` and start QualiFile. This entrypoint includes `requirements/runtime.txt`, including the calendar, encryption and time-zone dependencies. Restart an already running server after updating its environment. On Windows, a missing `tzdata` package can reject even valid zones such as `Europe/Brussels` or `UTC`. Selecting another zone does not repair a missing database.

| Message or condition | Next action |
| --- | --- |
| Application is not configured | Enter the approved public application client ID for the Outlook connection, or select ICS subscription. |
| Published calendar link is invalid | Copy the full ICS publication link from Outlook, not the HTML view link. |
| Subscription cannot update | Check internet access and whether the calendar is still published. Cached events remain available. |
| Events are absent from a subscription | Check the date range and detail level published by Outlook. A private event may have limited information. |
| A subscription time is incorrect | Check the source event's time zone and the subscription's fallback time zone. |
| Calendar time zone data is unavailable | Update the dependencies in the Python environment used to launch DEV, then restart that server. For a portable build, use a complete verified package. |
| Unsupported or excessively complex recurrence | The feed was not partially imported. Keep using the previous cache and review the reported source limitation. |
| Administrator approval required | Ask the organization's administrator to review the registration and delegated permissions. |
| Read access works but writing is unavailable | Leave the account in consultation mode or request the optional write permission. |
| Calendar or event is read-only | Use an editable calendar and respect organizer restrictions. |
| Sign-in has expired or was revoked | Reconnect that account through Microsoft. |
| Microsoft temporarily limits requests | Allow the retry delay to complete, repeated refresh requests do not remove Microsoft's limit. |
| Availability is unknown | The attendee's organization may not expose availability, do not treat unknown slots as free. |
| Concurrent event change | Reload the latest Outlook version and reapply the intended edit. |

## Reference

- [Register an application for Microsoft Graph](https://learn.microsoft.com/en-us/graph/auth-register-app-v2)
- [Interactive MSAL Python authentication](https://learn.microsoft.com/en-us/entra/msal/python/getting-started/acquiring-tokens)
- [Microsoft Graph calendar overview](https://learn.microsoft.com/en-us/graph/outlook-calendar-concept-overview)
- [Create events and invitations](https://learn.microsoft.com/en-us/graph/api/user-post-events?view=graph-rest-1.0)
- [Publish and subscribe to Outlook calendars](https://learn.microsoft.com/en-us/exchange/sharing/publish-subscribe-calendars)
