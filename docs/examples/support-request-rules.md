# Support request routing: synthetic build exercise

This is a small, fictional exercise for learning the handoff workflow. It is a proposed local implementation, not an operational support system.

## Request contract

Each request has a nonempty `requestId` and an array of category strings. Supported categories are `account` and `billing`. Category comparisons are exact and case-sensitive. Ignore repeated copies of the same category when deciding whether a request is ambiguous.

Malformed request fields produce an explicit validation error and no case record. Validation errors are separate from routing results.

## Routing rules

- Exactly one distinct category, `account`: propose the queue `account-support`.
- Exactly one distinct category, `billing`: propose the queue `billing-support`.
- No category, any unknown category, or more than one distinct category: keep the request `pending_review` with no queue.
- Reprocessing an identical `requestId` and identical payload returns the original result and leaves one case record.
- Reusing a request ID with a different payload reports a conflict and leaves the original record unchanged.

## Result contract

Return `requestId`, `status`, `queue`, and `reason`. `status` is `proposed_assignment`, `pending_review`, or `conflict`. `queue` is null unless there is one unambiguous supported category. A result is a proposed decision in a local test store, not an instruction to contact an external service.

## Fixture expectations

| Request ID | Categories | Expected status | Expected queue |
| --- | --- | --- | --- |
| SYN-001 | `["account"]` | proposed_assignment | account-support |
| SYN-002 | `["billing"]` | proposed_assignment | billing-support |
| SYN-003 | `["unknown"]` | pending_review | null |
| SYN-004 | `["account", "billing"]` | pending_review | null |
| SYN-001 again | `["account"]` | original result; one stored record | account-support |

Also check empty categories, duplicate category strings, and conflicting reuse of a request ID. Required evidence consists of the test results, the implementation revision, the handoff package digest, and a list of assumptions and untested behavior. This file supplies expectations; it is not evidence that an implementation has passed them.
