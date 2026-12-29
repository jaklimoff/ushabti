"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/client";
import { NOBODY } from "@/lib/colors";
import { emailedLine } from "@/lib/emailed";
import { INVITE_DAYS, invitesEndSaid } from "@/lib/invite-link";
import { opensOnlyHere, REACHABLE_ADDRESS_HELP } from "@/lib/local-link";
import { editedText } from "@/lib/leave";
import {
  AGENT_ACTS,
  AGENT_ACT_WORDS,
  agentMay,
  maySaid,
  canManage,
  isOwner,
  outranks,
  roleChangeRefusal,
  rolesOffered,
  type AgentAct,
  type Role,
} from "@/lib/roles";
import { isListening } from "@/lib/presence";
import { tokenAgo } from "@/lib/token-dates";
import { AGENT_RULES_MAX, AGENT_RULES_SOFT, rulesCount, startingRules } from "@/lib/agent-rules";
import { useBoard } from "@/components/board/store";
import { Avatar } from "@/components/ui/Avatar";
import { Button, IconButton } from "@/components/ui/Button";
import { CopyField } from "@/components/ui/CopyField";
import { Chevron } from "@/components/ui/Marks";
import {
  Checkbox,
  ColorSwatches,
  FaceSwatches,
  Field,
  Input,
  Label,
  Select,
  TextArea,
} from "@/components/ui/Form";
import { useSaveOnLeave } from "@/components/ui/useSaveOnLeave";
import { useRingReader } from "@/components/ui/SidebarProvider";
import { useSavedBox } from "@/components/ui/useSavedBox";
import {
  againFrom,
  ChangedWhileTyping,
  type Unsaved,
  unsavedOf,
} from "@/components/board/panel/shared";
import {
  Card,
  EmptyState,
  Foot,
  FootNote,
  Note,
  ReadFailed,
  Row,
  Section,
  Tag,
  linkedWords,
} from "@/components/ui/Layout";
import { ConfirmRow, useConfirm } from "@/components/ui/ConfirmRow";
import { TokenRow } from "@/components/ui/TokenRow";
import { headerFileLines } from "@/lib/gateway";
import type { AgentDTO, InviteDTO, MemberDTO } from "@/lib/types";
import { BOARD_TOOLS, EDIT_TOOLS, watchCommand } from "@/lib/watch-command";
import { PageHead } from "./SettingsShell";
import styles from "./settings.module.css";
import { errorText } from "@/lib/error-text";

/**
 * `mail` is whether the server mails a link, which takes mail and
 * `USHABTI_URL` both; off, no screen mentions email.
 * `gatewayHeaders` names the headers a gateway in front of the board asks
 * for; none, and Connect has no headers step.
 */
export function PeoplePanel({
  mail,
  gatewayHeaders = [],
}: {
  mail: boolean;
  gatewayHeaders?: readonly string[];
}) {
  const { data } = useBoard();
  const [agents, setAgents] = useState<AgentDTO[] | null>(null);
  /* Whether the last read failed. A list kept from a read before it stays on
     screen under the sentence; none at all is never drawn as "no agents". */
  const [failed, setFailed] = useState(false);
  const projectId = data.project.id;

  /* Of two reads only the newer lands, so a slow first read cannot put
     back a list a token tick already read again. */
  const asked = useRef(0);
  const loadAgents = useCallback(async () => {
    const ask = ++asked.current;
    try {
      const res = await api.get<{ agents: AgentDTO[] }>(`/api/projects/${projectId}/agents`);
      if (ask !== asked.current) return;
      setAgents(res.agents);
      setFailed(false);
    } catch {
      if (ask === asked.current) setFailed(true);
    }
  }, [projectId]);

  // The agent list is not part of the board, so it is fetched rather than
  // rendered on the server: the token tick has to be able to ask again.
  useEffect(() => {
    const ask = ++asked.current;
    void api
      .get<{ agents: AgentDTO[] }>(`/api/projects/${projectId}/agents`)
      .then((res) => {
        if (ask !== asked.current) return;
        setAgents(res.agents);
        setFailed(false);
      })
      .catch(() => ask === asked.current && setFailed(true));
    return () => {
      asked.current += 1;
    };
  }, [projectId]);

  /* Listening is a lease the stream keeps touching, and it runs out with
     nothing ringing, so the list is read again on a ring and on a look,
     the one Home takes while an agent works. A hidden tab reads nothing. */
  useRingReader(
    useCallback(() => void loadAgents(), [loadAgents]),
    { working: true },
  );

  return (
    <>
      <PageHead
        title="People"
        note="Who works on this board, people and agents, and what each may do."
      />
      <Members mail={mail} />
      <Agents agents={agents} failed={failed} reload={loadAgents} gateway={gatewayHeaders} />
      <AgentRules />
    </>
  );
}

/* ------------------------------------------------------------------ */

function Members({ mail }: { mail: boolean }) {
  const { data, refresh, notify, user, send } = useBoard();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [error, setError] = useState<string | null>(null);
  /** The link, held until the person leaves the page, as a reset link is. */
  const [invited, setInvited] = useState<{ email: string; link: string; emailed: boolean } | null>(
    null,
  );
  /**
   * The link New link made for each invite, under its row, held as the link
   * of an Add is. Never beside an older one of the same email: each act that
   * makes or ends a link takes away the one shown before.
   */
  const [newLinks, setNewLinks] = useState<ReadonlyMap<string, Made>>(new Map());
  /** The emails whose New link is on its way, so a second press does nothing. */
  const making = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const emailBox = useRef<HTMLInputElement>(null);
  const canEdit = canManage(data.project.role);

  /** Takes away every link the page shows for this email. */
  function forget(email: string) {
    setInvited((shown) => (shown?.email === email ? null : shown));
    setNewLinks((shown) => {
      if (!shown.has(email)) return shown;
      const next = new Map(shown);
      next.delete(email);
      return next;
    });
  }

  async function invite() {
    const value = email.trim();
    if (busy) return;
    /* The button is never off for an empty box: a press says what is
       missing, under the box, and puts the cursor there. */
    if (!value) {
      setError("Type the email of the person to add.");
      emailBox.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    setInvited(null);
    try {
      const answer = await send.post<{ invite?: InviteDTO; link?: string; emailed?: boolean }>(
        `/api/projects/${data.project.id}/members`,
        { email: value, role },
      );
      // Every email waits as an invite until its person says yes.
      if (answer.invite && answer.link) {
        forget(answer.invite.email);
        setInvited({
          email: answer.invite.email,
          link: answer.link,
          emailed: answer.emailed === true,
        });
      }
      setEmail("");
      setRole("member");
      await refresh();
    } catch (err) {
      // Inline rather than a toast: the next step is the link underneath.
      setError(errorText(err, "Could not add that person."));
    } finally {
      setBusy(false);
    }
  }

  async function remove(member: MemberDTO) {
    try {
      await send.del(`/api/projects/${data.project.id}/members/${member.id}`);
      if (member.id === user.id) router.replace("/projects");
      else await refresh();
    } catch (err) {
      notify(errorText(err, "Could not remove that person."));
    }
  }

  async function changeRole(member: MemberDTO, role: Role) {
    try {
      await send.patch(`/api/projects/${data.project.id}/members/${member.id}`, { role });
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not change that role."));
    }
  }

  async function withdraw(invite: InviteDTO) {
    try {
      await send.del(
        `/api/projects/${data.project.id}/invites/${encodeURIComponent(invite.email)}`,
      );
      forget(invite.email);
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not withdraw that invite."));
    }
  }

  async function newLink(invite: InviteDTO) {
    const email = invite.email;
    if (making.current.has(email)) return;
    making.current.add(email);
    setPending(new Set(making.current));
    try {
      const answer = await send.post<{ link: string; emailed?: boolean }>(
        `/api/projects/${data.project.id}/invites/${encodeURIComponent(email)}`,
      );
      forget(email);
      setNewLinks((shown) =>
        new Map(shown).set(email, { link: answer.link, emailed: answer.emailed === true }),
      );
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not make a new link."));
      // Used or withdrawn meanwhile: the list says so once it is read again.
      if (err instanceof ApiError && err.status === 404) await refresh();
    } finally {
      making.current.delete(email);
      setPending(new Set(making.current));
    }
  }

  const people = data.members.filter((m) => m.kind === "human");
  /* The route asks the role rule as if the new person were a member being
     given this role, so the select offers what that rule allows. */
  const inviteRoles = (["member", "admin"] as const).filter(
    (next) =>
      next === "member" ||
      !roleChangeRefusal({
        actor: data.project.role,
        target: "member",
        targetKind: "human",
        next,
        self: false,
      }),
  );
  const inviteLine = invited && emailedLine(mail, invited.emailed, invited.email);

  return (
    <Section
      title="Members"
      note="An admin adds people and changes the structure. Only the owner deletes the project."
    >
      <Card>
        <div className={`${styles.cardHead} ${styles.memberHead}`}>
          <span className={styles.memberHeadWho}>Person</span>
          <span className={styles.memberHeadRole}>Role</span>
        </div>
        {people.map((member) => (
          <MemberRow
            key={member.id}
            member={member}
            isSelf={member.id === user.id}
            canRemove={
              member.id === user.id
                ? !isOwner(member.role)
                : outranks(data.project.role, member.role)
            }
            /* Never your own row: /account changes a password you know. The
               route asks the same `outranks`, so an admin gets it for a
               member and only the owner for an admin. */
            canReset={member.id !== user.id && outranks(data.project.role, member.role)}
            roles={rolesOffered(data.project.role, member.role, member.kind, member.id === user.id)}
            onRole={(role) => void changeRole(member, role)}
            projectId={data.project.id}
            mail={mail}
            onRemove={() => void remove(member)}
            invitesSent={
              data.invites.filter((invite) => invite.live && invite.invitedBy === member.id).length
            }
          />
        ))}
        {data.invites.map((invite) => (
          <InviteRow
            key={invite.email}
            invite={invite}
            canEdit={canEdit}
            mail={mail}
            made={newLinks.get(invite.email) ?? null}
            pending={pending.has(invite.email)}
            onNewLink={() => void newLink(invite)}
            onWithdraw={() => void withdraw(invite)}
          />
        ))}

        {canEdit && (
          <Foot>
            <Input
              ref={emailBox}
              grow
              aria-label="Email of the new member"
              value={email}
              invalid={error !== null}
              placeholder="friend@example.com"
              onChange={(e) => {
                setEmail(e.target.value);
                setError(null);
                setInvited(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && void invite()}
            />
            {inviteRoles.length > 1 && (
              <span className={styles.inviteRole}>
                <Select
                  aria-label="Role of the new member"
                  block
                  value={role}
                  onChange={(picked) => setRole(picked as Role)}
                  options={inviteRoles.map((r) => ({ value: r, label: roleWord(r) }))}
                />
              </span>
            )}
            <Button onClick={() => void invite()} busy={busy}>
              {busy ? "Adding…" : "Add member"}
            </Button>
            {error ? (
              <FootNote>
                <span className={styles.footError} role="alert">
                  {error}
                </span>
              </FootNote>
            ) : invited ? (
              <FootNote>
                <Note>
                  {inviteLine === null ? (
                    <>
                      {invited.email} is invited. Send them this link; they join when they open it
                      and sign in or sign up with that email. It works once, for {INVITE_DAYS} days.
                    </>
                  ) : (
                    <>
                      {inviteLine} They join when they open this link and sign in or sign up with
                      that email. It works once, for {INVITE_DAYS} days.
                    </>
                  )}
                </Note>
                <CopyField value={invited.link} label="the invite link" />
                <OnlyHere link={invited.link} />
              </FootNote>
            ) : (
              <FootNote>
                <Note>
                  Everybody added gets an invite link, and joins when they open it and sign in or
                  sign up with that email — even on a closed board.
                </Note>
              </FootNote>
            )}
          </Foot>
        )}
      </Card>
    </Section>
  );
}

function MemberRow({
  member,
  isSelf,
  canRemove,
  canReset,
  roles,
  onRole,
  projectId,
  mail,
  onRemove,
  invitesSent,
}: {
  member: MemberDTO;
  isSelf: boolean;
  canRemove: boolean;
  canReset: boolean;
  /** The roles the select offers; empty when this row has no select. */
  roles: Role[];
  onRole: (role: Role) => void;
  projectId: string;
  mail: boolean;
  onRemove: () => void;
  /** The open invites this person sent, which end with a removal. */
  invitesSent: number;
}) {
  const { notify, send } = useBoard();
  const confirm = useConfirm();
  const reset = useConfirm();
  /**
   * What became of the last press: the link, held until the person leaves the
   * page as a token is, only when mail is off; otherwise only whether it was
   * emailed. A refusal is drawn here too, under the row it is about.
   */
  const [made, setMade] = useState<
    { link?: string; emailed: boolean } | { refused: string } | null
  >(null);

  async function makeLink() {
    try {
      const res = await send.post<{ link?: string; emailed?: boolean }>(
        `/api/projects/${projectId}/members/${member.id}/reset`,
      );
      setMade({ link: res.link, emailed: res.emailed === true });
    } catch (err) {
      const said = errorText(err, "Could not make a reset link.");
      if (err instanceof ApiError && err.status === 403) setMade({ refused: said });
      else notify(said);
    }
  }

  if (confirm.asking) {
    return (
      <ConfirmRow
        question={
          isSelf
            ? `Leave this project? Only the owner or an admin can put you back.${invitesEndSaid(invitesSent, true)}`
            : `Remove ${member.name}? They lose the board; their tasks and comments stay.${invitesEndSaid(invitesSent, false)}`
        }
        confirmLabel={isSelf ? "Yes, leave" : "Yes, remove"}
        onConfirm={() => confirm.confirm(onRemove)}
        onCancel={confirm.cancel}
      />
    );
  }

  if (reset.asking) {
    return (
      <ConfirmRow
        question={
          mail
            ? `Email ${member.name} a reset link? It signs them out everywhere once used.`
            : `Make a reset link for ${member.name}? It signs them out everywhere once used.`
        }
        confirmLabel="Yes, make a link"
        onConfirm={() => reset.confirm(() => void makeLink())}
        onCancel={reset.cancel}
      />
    );
  }

  return (
    <>
      {/* Columns, so the role of every row starts in one place: who, their
          role, then what can be done to them. */}
      <Row className={styles.memberRow}>
        <span className={styles.memberFace}>
          <Avatar name={member.name} color={member.color} emoji={member.emoji} size={32} />
        </span>
        <span className={styles.memberWho}>
          <span className={styles.memberNameLine}>
            <span className={styles.memberName}>{member.name}</span>
            {isSelf && <Tag>You</Tag>}
          </span>
          <span className={styles.memberMail}>{member.email}</span>
        </span>
        <span className={styles.memberMeta}>
          <span className={styles.memberRole}>
            {roles.length > 0 ? (
              /* Saves on change. The hand-over is not here: it is the
                 danger zone's, where it asks first. */
              <Select
                aria-label={`Role of ${member.name}`}
                block
                value={member.role}
                onChange={(picked) => onRole(picked as Role)}
                options={roles.map((role) => ({ value: role, label: roleWord(role) }))}
              />
            ) : (
              <span className={styles.roleText}>{roleWord(member.role)}</span>
            )}
          </span>
          {canReset && (
            <span className={styles.memberReset}>
              <Button variant="text" onClick={reset.ask}>
                Reset password
              </Button>
            </span>
          )}
        </span>
        {canRemove && (
          <IconButton
            danger
            label={isSelf ? "Leave the project" : `Remove ${member.name}`}
            title={isSelf ? "Leave the project" : "Remove from the project"}
            className={styles.memberRemove}
            onClick={confirm.ask}
          >
            ✕
          </IconButton>
        )}
      </Row>
      {made && "refused" in made && (
        <div className={styles.resetLink} data-testid="reset-link" role="alert">
          <Note>{made.refused}</Note>
        </div>
      )}
      {made && !("refused" in made) && (
        <div className={styles.resetLink} data-testid="reset-link">
          {made.link ? (
            <>
              <Note>
                Send this to {member.name}. It works once, for 24 hours. Reloading this page hides
                it for good.
              </Note>
              <CopyField value={made.link} label="the reset link" loud />
            </>
          ) : (
            /* With mail on the link goes only to their own address, so a
               failed send is tried again with a new link, never shown. */
            <Note>
              {made.emailed
                ? `Emailed to ${member.email ?? member.name}. It works once, for 24 hours.`
                : `Could not email ${member.email ?? member.name}. Make a new link to try again.`}
            </Note>
          )}
        </div>
      )}
    </>
  );
}

/** A link New link made, and whether the server emailed it. */
type Made = { link: string; emailed: boolean };

function InviteRow({
  invite,
  canEdit,
  mail,
  made,
  pending,
  onNewLink,
  onWithdraw,
}: {
  invite: InviteDTO;
  canEdit: boolean;
  mail: boolean;
  /** The link the last New link made here, until the page is left. */
  made: Made | null;
  /** True while a New link of this row is on its way. */
  pending: boolean;
  onNewLink: () => void;
  onWithdraw: () => void;
}) {
  const confirm = useConfirm();
  const again = useConfirm();

  if (confirm.asking) {
    return (
      <ConfirmRow
        question={`Withdraw the invite for ${invite.email}? Its link stops working.`}
        confirmLabel="Yes, withdraw"
        onConfirm={() => confirm.confirm(onWithdraw)}
        onCancel={confirm.cancel}
      />
    );
  }

  if (again.asking) {
    return (
      <ConfirmRow
        question={
          mail
            ? `Email ${invite.email} a new link? The old link stops working.`
            : `Make a new link for ${invite.email}? The old link stops working.`
        }
        confirmLabel="Yes, make a link"
        onConfirm={() => again.confirm(onNewLink)}
        onCancel={again.cancel}
      />
    );
  }

  const line = made && emailedLine(mail, made.emailed, invite.email);

  return (
    <>
      <Row data-testid="invite-row" className={styles.memberRow}>
        <span className={styles.memberFace}>
          <Avatar name={invite.email} color={NOBODY} size={32} />
        </span>
        <span className={styles.memberWho}>
          <span className={styles.memberNameLine}>
            <span className={styles.memberMail}>{invite.email}</span>
            <span className={styles.memberTag}>
              <Tag tone={invite.live ? "live" : "warn"}>
                {invite.live ? "Invited" : "Link expired"}
              </Tag>
            </span>
          </span>
        </span>
        {/* A dead invite stays listed so its email still reads as asked for,
            and New link mends it in one press: its old link opens nothing,
            so there is nothing to ask about. */}
        <span className={styles.memberMeta}>
          <span className={styles.memberRole}>
            <span className={styles.roleText}>{roleWord(invite.role)}</span>
          </span>
          {canEdit && (
            <span className={styles.memberReset}>
              <Button
                variant="text"
                busy={pending}
                aria-label={`New link for ${invite.email}`}
                onClick={invite.live ? again.ask : onNewLink}
              >
                New link
              </Button>
            </span>
          )}
        </span>
        {canEdit && (
          <IconButton
            danger
            label={`Withdraw the invite for ${invite.email}`}
            title="Withdraw the invite"
            className={styles.memberRemove}
            onClick={confirm.ask}
          >
            ✕
          </IconButton>
        )}
      </Row>
      {made && (
        <div className={styles.resetLink} data-testid="invite-link" role="status">
          <Note>
            {line ?? `Send this link to ${invite.email}.`} The old link does not work any more. This
            one works once, for {INVITE_DAYS} days.
          </Note>
          <CopyField value={made.link} label="the invite link" loud />
          <OnlyHere link={made.link} />
        </div>
      )}
    </>
  );
}

/**
 * Said under a link that opens only on the computer that made it. It stops
 * nothing: the person may still mean to open it there.
 */
function OnlyHere({ link }: { link: string }) {
  if (!opensOnlyHere(link)) return null;
  return (
    <Note>
      This link opens only on this computer: first give the board{" "}
      <a
        className={styles.onlyHereLink}
        href={REACHABLE_ADDRESS_HELP}
        target="_blank"
        rel="noreferrer"
      >
        an address your team can reach
      </a>
      .
    </Note>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Agents are members too, so everything else on this page already works for
 * them. Only two things are theirs alone: they are created here rather than
 * invited by email, and they sign in with a token rather than a password.
 */
function Agents({
  agents,
  failed,
  reload,
  gateway,
}: {
  agents: AgentDTO[] | null;
  failed: boolean;
  reload: () => Promise<void>;
  gateway: readonly string[];
}) {
  const { data, notify, refresh, send } = useBoard();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  /* What the last press lacked, said under the box rather than in a toast. */
  const [missing, setMissing] = useState<string | null>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  /** The plain text of a token, held until the person leaves the page. */
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  /** The agents folded open. All start closed; one just added opens, so Connect is one press away. */
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const canEdit = canManage(data.project.role);
  const projectId = data.project.id;

  async function create() {
    const trimmed = name.trim();
    if (busy) return;
    if (!trimmed) {
      setMissing("Name the agent after the job it does.");
      nameBox.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const res = await send.post<{ agent: { id: string } }>(`/api/projects/${projectId}/agents`, {
        name: trimmed,
      });
      setName("");
      setOpen((current) => new Set(current).add(res.agent.id));
      await reload();
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not add the agent."));
    } finally {
      setBusy(false);
    }
  }

  /** True when the token was made, so the name box can close. */
  async function connect(agent: AgentDTO, tokenName: string): Promise<boolean> {
    try {
      const res = await send.post<{ token: { id: string }; secret: string }>(
        `/api/projects/${projectId}/agents/${agent.id}/tokens`,
        { name: tokenName },
      );
      setSecrets((current) => ({ ...current, [res.token.id]: res.secret }));
      await reload();
      return true;
    } catch (err) {
      notify(errorText(err, "Could not issue a token."));
      return false;
    }
  }

  async function revoke(tokenId: string) {
    try {
      await send.del(`/api/agent-tokens/${tokenId}`);
      setSecrets((current) => {
        const next = { ...current };
        delete next[tokenId];
        return next;
      });
      await reload();
    } catch (err) {
      notify(errorText(err, "Could not revoke the token."));
    }
  }

  /* The board draws the agent too, so the board is asked again with the list. */
  async function changeFace(
    agent: AgentDTO,
    patch: { color?: string; emoji?: string | null },
  ): Promise<void> {
    try {
      await send.patch(`/api/projects/${projectId}/agents/${agent.id}`, patch);
      await reload();
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not change the agent."));
    }
  }

  /* Only the list draws the switches, so only the list is asked again. */
  async function changeAct(agent: AgentDTO, act: AgentAct, on: boolean): Promise<void> {
    try {
      await send.patch(`/api/projects/${projectId}/agents/${agent.id}`, { acts: { [act]: on } });
    } catch (err) {
      notify(errorText(err, "Could not change what the agent may do."));
    }
    await reload();
  }

  /** True when the name was saved; a refused one puts the old name back. */
  async function rename(agent: AgentDTO, next: string): Promise<boolean> {
    try {
      await send.patch(`/api/projects/${projectId}/agents/${agent.id}`, { name: next });
      await reload();
      await refresh();
      return true;
    } catch (err) {
      notify(errorText(err, "Could not rename the agent."));
      return false;
    }
  }

  async function remove(agent: AgentDTO) {
    try {
      await send.del(`/api/projects/${projectId}/agents/${agent.id}`);
      await reload();
      await refresh();
    } catch (err) {
      notify(errorText(err, "Could not remove the agent."));
    }
  }

  return (
    <Section id="agents" title="Agents">
      <Card>
        {failed && (
          <ReadFailed retry={() => void reload()}>
            Could not read the agents and their tokens.
          </ReadFailed>
        )}

        {agents === null && !failed && (
          <Row>
            <Note>Loading…</Note>
          </Row>
        )}

        {agents !== null && agents.length === 0 && !failed && (
          <EmptyState title="No agents yet.">
            An agent is a machine member. It signs in with a token, holds a card, and says on that
            card what it is doing while it works. Name it after the job it does.
          </EmptyState>
        )}

        {(agents ?? []).map((agent) => (
          <AgentBox
            key={agent.id}
            agent={agent}
            projectId={projectId}
            canEdit={canEdit}
            secrets={secrets}
            open={open.has(agent.id)}
            onToggle={() =>
              setOpen((current) => {
                const next = new Set(current);
                if (!next.delete(agent.id)) next.add(agent.id);
                return next;
              })
            }
            onConnect={(tokenName) => connect(agent, tokenName)}
            onRevoke={(id) => void revoke(id)}
            onRemove={() => void remove(agent)}
            onFace={(patch) => changeFace(agent, patch)}
            onRename={(next) => rename(agent, next)}
            onAct={(act, on) => changeAct(agent, act, on)}
            reload={reload}
            gateway={gateway}
          />
        ))}

        {canEdit && (
          <Foot>
            <Input
              ref={nameBox}
              grow
              aria-label="Name of the new agent"
              value={name}
              invalid={missing !== null}
              placeholder="Builder"
              onChange={(e) => {
                setName(e.target.value);
                setMissing(null);
              }}
              onKeyDown={(e) => e.key === "Enter" && void create()}
            />
            <Button onClick={() => void create()} busy={busy}>
              Add agent
            </Button>
            {missing && (
              <FootNote>
                <span className={styles.footError} role="alert">
                  {missing}
                </span>
              </FootNote>
            )}
          </Foot>
        )}
      </Card>
      <p className={`${styles.agentsAfter} ${linkedWords}`}>
        A token that acts as you, not as an agent, is on your{" "}
        <Link href="/account">Account page</Link>.
      </p>
    </Section>
  );
}

function AgentBox({
  agent,
  projectId,
  canEdit,
  secrets,
  open,
  onToggle,
  onConnect,
  onRevoke,
  onRemove,
  onFace,
  onRename,
  onAct,
  reload,
  gateway,
}: {
  agent: AgentDTO;
  projectId: string;
  canEdit: boolean;
  secrets: Record<string, string>;
  open: boolean;
  onToggle: () => void;
  onConnect: (tokenName: string) => Promise<boolean>;
  onRevoke: (tokenId: string) => void;
  onRemove: () => void;
  onFace: (patch: { color?: string; emoji?: string | null }) => Promise<void>;
  onRename: (name: string) => Promise<boolean>;
  onAct: (act: AgentAct, on: boolean) => Promise<void>;
  reload: () => Promise<void>;
  gateway: readonly string[];
}) {
  const confirm = useConfirm();
  /** The name of the token about to be made; null while nobody is making one. */
  const [naming, setNaming] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [unnamed, setUnnamed] = useState(false);
  const tokenBox = useRef<HTMLInputElement>(null);
  const face = usePickedFace(agent, onFace);
  const box = useRef<HTMLInputElement>(null);
  /* The box holds a name that another tab can change under it, so only what
     this tab typed may be written back. */
  const [typed, setTyped] = useState(false);
  const listening = agent.tokens.some((token) => isListening(token.listeningAt));
  const tokens = agent.tokens.length;
  const detail = useId();

  /* The name saves on blur, and a closed tab sends no blur. */
  useSaveOnLeave(() => {
    const edit = typed ? editedText(box.current?.value ?? "", agent.name) : null;
    return edit
      ? {
          method: "PATCH",
          url: `/api/projects/${projectId}/agents/${agent.id}`,
          body: { name: edit },
        }
      : null;
  });

  async function make() {
    const tokenName = (naming ?? "").trim();
    if (making) return;
    if (!tokenName) {
      setUnnamed(true);
      tokenBox.current?.focus();
      return;
    }
    setMaking(true);
    const made = await onConnect(tokenName);
    setMaking(false);
    if (made) setNaming(null);
  }

  return (
    <div className={styles.agentBox} data-testid="agent-box">
      {/* Folded, an agent is one line: who, what it may do, whether it hears. */}
      <button
        type="button"
        className={styles.agentHead}
        aria-expanded={open}
        aria-controls={open ? detail : undefined}
        onClick={onToggle}
      >
        <Avatar
          name={agent.name}
          color={face.color}
          emoji={face.emoji}
          size={30}
          kind="agent"
          square
        />
        <span className={styles.agentWho}>
          <span className={styles.memberName}>{agent.name}</span>
          <span className={styles.agentSays}>
            {maySaid(agent.acts)} ·{" "}
            {tokens === 0 ? "no token" : `${tokens} ${tokens === 1 ? "token" : "tokens"}`}
          </span>
        </span>
        <span className={listening ? styles.agentHears : styles.agentSilent}>
          <span className={listening ? styles.agentDot : styles.agentDotOff} aria-hidden />
          {listening ? "Listening" : "Not listening"}
        </span>
        <Chevron size={12} className={styles.agentCaret} />
      </button>

      {/* Open, each part is a row with its label in the side column, in the
          order a new agent is set up: tokens first, because connecting is why
          it was opened, then what it may do, then how it looks. */}
      {open && (
        <div className={styles.agentDetail} id={detail}>
          <div className={styles.agentPart}>
            <Label className={styles.agentLabel}>Tokens</Label>
            <div className={styles.tokens}>
              {agent.tokens.map((token) => (
                <AgentTokenRow
                  key={token.id}
                  token={token}
                  others={tokens - 1}
                  agentName={agent.name}
                  secret={secrets[token.id]}
                  canEdit={canEdit}
                  onRevoke={() => onRevoke(token.id)}
                  reload={reload}
                  gateway={gateway}
                />
              ))}
              {!canEdit && tokens === 0 && <span className={styles.tokensNone}>None yet.</span>}
              {/* A token is how an agent connects, so the first one is
                  Connect and every one after it is a new token. */}
              {canEdit && naming === null && (
                <div className={styles.tokenNaming}>
                  <Button variant="ghost" onClick={() => setNaming(today())}>
                    {tokens === 0 ? "Connect" : "New token"}
                  </Button>
                </div>
              )}
              {canEdit && naming !== null && (
                <div className={styles.tokenNaming} data-testid="token-name">
                  <Input
                    ref={tokenBox}
                    grow
                    autoFocus
                    maxLength={60}
                    aria-label={`Name of the new token for ${agent.name}`}
                    value={naming}
                    invalid={unnamed}
                    onChange={(e) => {
                      setNaming(e.target.value);
                      setUnnamed(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void make();
                      if (e.key === "Escape") setNaming(null);
                    }}
                  />
                  <Button variant="ghost" onClick={() => setNaming(null)}>
                    Cancel
                  </Button>
                  <Button onClick={() => void make()} busy={making}>
                    Make token
                  </Button>
                  {unnamed && (
                    <span className={styles.tokenNamingError} role="alert">
                      Name the token, so you can tell it from the next one.
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <MayLine agent={agent} canEdit={canEdit} onAct={onAct} />

          {canEdit && (
            <>
              <div className={styles.agentPart} data-testid="agent-face">
                <Label className={styles.agentLabel}>Name</Label>
                {/* The part is labelled Name already, so the box carries no second label. */}
                <div className={styles.agentField}>
                  <Input
                    key={agent.name}
                    ref={box}
                    width="medium"
                    maxLength={80}
                    aria-label={`Name of the agent ${agent.name}`}
                    defaultValue={agent.name}
                    onChange={() => setTyped(true)}
                    onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                    onBlur={(e) => {
                      setTyped(false);
                      const input = e.currentTarget;
                      const edit = editedText(input.value, agent.name);
                      if (!edit) {
                        input.value = agent.name;
                        return;
                      }
                      void onRename(edit).then((saved) => {
                        if (!saved) input.value = agent.name;
                      });
                    }}
                  />
                  <span className={styles.agentNote}>
                    A mention of the new name wakes it. Its comments and runs show the new name;
                    text already written keeps the old one.
                  </span>
                </div>
              </div>
              <div className={styles.agentPart}>
                <Label className={styles.agentLabel}>Colour</Label>
                <div className={styles.agentField}>
                  <ColorSwatches
                    name={agent.name}
                    emoji={face.emoji}
                    kind="agent"
                    label={`Colour of ${agent.name}`}
                    value={face.color}
                    onPick={(color) => face.pick({ color })}
                  />
                  <span className={styles.agentNote}>
                    Pick one no other agent and no person on the team wears.
                  </span>
                </div>
              </div>
              <div className={styles.agentPart}>
                <Label className={styles.agentLabel}>Emoji</Label>
                <div className={styles.agentField}>
                  <FaceSwatches
                    name={agent.name}
                    color={face.color}
                    kind="agent"
                    label={`Emoji of ${agent.name}`}
                    value={face.emoji}
                    onPick={(emoji) => face.pick({ emoji })}
                  />
                  <span className={styles.agentNote}>
                    Worn on the colour in place of the ◆, with a small ◆ beside it.
                  </span>
                </div>
              </div>
            </>
          )}

          {canEdit &&
            (confirm.asking ? (
              <ConfirmRow
                question={`Remove ${agent.name}? Its tokens stop working at once. Its runs, its comments and its activity stay on the tasks.`}
                confirmLabel="Yes, remove"
                onConfirm={() => confirm.confirm(onRemove)}
                onCancel={confirm.cancel}
              />
            ) : (
              <div className={styles.agentFoot}>
                <Button variant="danger" onClick={confirm.ask}>
                  Remove {agent.name}
                </Button>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

/**
 * What an admin lets this agent do on this board. A switch only takes away,
 * and the server refuses an act that is off whatever the agent was told. A
 * toggle saves on click and holds still until its answer comes, so a second
 * click cannot race the first.
 */
function MayLine({
  agent,
  canEdit,
  onAct,
}: {
  agent: AgentDTO;
  canEdit: boolean;
  onAct: (act: AgentAct, on: boolean) => Promise<void>;
}) {
  const [saving, setSaving] = useState<AgentAct | null>(null);
  const said = useId();

  async function flip(act: AgentAct, on: boolean) {
    if (saving) return;
    setSaving(act);
    await onAct(act, on);
    setSaving(null);
  }

  return (
    <div className={styles.agentPart} data-testid="agent-may">
      <Label className={styles.agentLabel}>May</Label>
      <div className={styles.mayBlock}>
        <div className={styles.mayGrid}>
          {AGENT_ACTS.map((act) => (
            <Checkbox
              key={act}
              quiet
              className={styles.act}
              label={
                <span className={styles.actSay}>
                  <span className={styles.actName}>{AGENT_ACT_WORDS[act].label}</span>
                  <span id={`${said}-${act}`} className={styles.actNote}>
                    {AGENT_ACT_WORDS[act].note}
                  </span>
                </span>
              }
              aria-label={`${agent.name} may ${AGENT_ACT_WORDS[act].verb}`}
              aria-describedby={`${said}-${act}`}
              checked={agentMay(agent.acts, act)}
              disabled={!canEdit || saving !== null}
              onChange={(e) => void flip(act, e.currentTarget.checked)}
            />
          ))}
        </div>
        <span className={styles.agentNote}>
          A switch only takes away: it never gives {agent.name} more than a member has.
        </span>
      </div>
    </div>
  );
}

/**
 * A pick shows at once and saves at once, as on the Account page. The saves go
 * out one after another, so the server keeps the last pick, and only the
 * newest pick hands the row back to the saved face: a slow answer never undoes
 * a pick made after it, and a refused one shows the face the server kept.
 */
function usePickedFace(
  agent: AgentDTO,
  save: (patch: { color?: string; emoji?: string | null }) => Promise<void>,
) {
  const [shown, setShown] = useState<{ color?: string; emoji?: string | null }>({});
  const saves = useRef<Promise<unknown>>(Promise.resolve());
  const newest = useRef(0);
  const color = shown.color ?? agent.color;
  const emoji = shown.emoji !== undefined ? shown.emoji : agent.emoji;

  function pick(patch: { color?: string; emoji?: string | null }) {
    if (patch.color === color || (patch.emoji !== undefined && patch.emoji === emoji)) return;
    const turn = (newest.current += 1);
    setShown((current) => ({ ...current, ...patch }));
    saves.current = saves.current.then(async () => {
      await save(patch);
      if (turn === newest.current) setShown({});
    });
  }

  return { color, emoji, pick };
}

function AgentTokenRow({
  token,
  others,
  agentName,
  secret,
  canEdit,
  onRevoke,
  reload,
  gateway,
}: {
  token: AgentDTO["tokens"][number];
  /** How many live tokens the agent keeps once this one is gone. */
  others: number;
  agentName: string;
  secret: string | undefined;
  canEdit: boolean;
  onRevoke: () => void;
  reload: () => Promise<void>;
  gateway: readonly string[];
}) {
  return (
    <TokenRow
      flush
      name={token.name}
      prefix={token.prefix}
      testId="token-row"
      fresh={Boolean(secret)}
      question={`Revoke the token “${token.name}”? ${
        others === 0
          ? `${agentName} stops working within one request.`
          : `${agentName} keeps working on its ${others === 1 ? "other token" : `${others} other tokens`}.`
      }`}
      onRevoke={canEdit ? onRevoke : null}
      meta={
        <>
          made {tokenAgo(token.createdAt)} ·{" "}
          {isListening(token.listeningAt) ? (
            <span className={styles.tokenLive}>listening now</span>
          ) : token.lastUsedAt ? (
            `last used ${tokenAgo(token.lastUsedAt)}`
          ) : (
            "never used"
          )}
        </>
      }
    >
      {secret && (
        <div className={styles.tokenSecret}>
          <Connect
            secret={secret}
            agentName={agentName}
            answered={token.lastUsedAt !== null}
            listening={isListening(token.listeningAt)}
            reload={reload}
            gateway={gateway}
          />
        </div>
      )}
    </TokenRow>
  );
}

/**
 * Everything the person has to do next, with the values already in it. The
 * old page printed a file path that is not on the machine of anybody who ran
 * the production image, and left them to work out their own base URL.
 */
function Connect({
  secret,
  agentName,
  answered,
  listening,
  reload,
  gateway,
}: {
  secret: string;
  agentName: string;
  answered: boolean;
  listening: boolean;
  reload: () => Promise<void>;
  /** The header names a gateway in front of the board asks for; none, and there is no headers step. */
  gateway: readonly string[];
}) {
  // The board knows its own address; the person was being asked to remember
  // it. Read through a store so the server render stays empty.
  const origin = useSyncExternalStore(
    subscribeNothing,
    () => window.location.origin,
    () => "",
  );
  const host = useSyncExternalStore(
    subscribeNothing,
    () => window.location.hostname,
    () => "",
  );

  // The loop is only closed when the token has actually been used, and then
  // again when the watcher in step 4 starts. Watch for both rather than
  // making the person reload and squint at "never used".
  useEffect(() => {
    if (answered && listening) return;
    const timer = setInterval(() => void reload(), 3000);
    return () => clearInterval(timer);
  }, [answered, listening, reload]);

  /* Behind a gateway every request carries the headers file, the install too,
     and --max-redirs 0 keeps a redirect from taking the file's secret to
     another host. curl's own check would need the headers spelled out again,
     so board.mjs, which reads the file, does the check. */
  const gated = gateway.length > 0;
  const curl = gated
    ? `curl -fsSL --max-redirs 0 -H @"$USHABTI_HEADERS_FILE"`
    : "curl -fsSL --max-redirs 0";
  const install = `mkdir -p ~/.claude/skills/ushabti && \\
  ${curl} ${origin}/skill/SKILL.md  -o ~/.claude/skills/ushabti/SKILL.md && \\
  ${curl} ${origin}/skill/board.mjs -o ~/.claude/skills/ushabti/board.mjs`;
  const env = `export USHABTI_URL=${origin}\nexport USHABTI_TOKEN=${secret}`;
  const check = gated
    ? "node ~/.claude/skills/ushabti/board.mjs me"
    : `curl -s $USHABTI_URL/api/agent/me -H "Authorization: Bearer $USHABTI_TOKEN"`;
  const step = gated ? 1 : 0;
  const watch = watchCommand(BOARD_TOOLS);
  const edits = watchCommand(EDIT_TOOLS);

  return (
    <div className={styles.connect} data-testid="agent-secret">
      <div className={styles.connectStep}>
        <Label>The token — readable only here, only now</Label>
        <CopyField value={secret} label="the token" loud />
      </div>

      <div className={styles.connectStep}>
        <Label>Connect Claude Code</Label>
        {gated && (
          <>
            <span className={styles.connectSay}>
              <span className={styles.connectNum}>1</span>
              Make the headers file the gateway asks for, then fill in the values from wherever your
              team keeps them. A file that is already there is left alone.
            </span>
            <CopyField value={headerFileLines(host, gateway)} label="the headers file" />
          </>
        )}
        <span className={styles.connectSay}>
          <span className={styles.connectNum}>{1 + step}</span>
          Put the skill where Claude Code finds it.
        </span>
        <CopyField value={install} label="the install command" />
        <span className={styles.connectSay}>
          <span className={styles.connectNum}>{2 + step}</span>
          Give it the board and the token.
        </span>
        <CopyField value={env} label="the environment" />
        <span className={styles.connectSay}>
          <span className={styles.connectNum}>{3 + step}</span>
          Check it.
        </span>
        <CopyField value={check} label="the check command" />
        <span className={styles.connectSay}>
          <span className={styles.connectNum}>{4 + step}</span>
          <span>
            Start it in the folder it should work in, and leave it running. A task assigned to{" "}
            {agentName} then starts it by itself. Take one of these two:
          </span>
        </span>
        <p className={styles.connectObey}>
          To work on the board: read, refine, comment, report. It gets no tool to edit a file, so a
          task like “Fix the footer” ends with a report and no change.
        </p>
        <CopyField value={watch} label="the watch command" />
        <p className={styles.connectObey}>
          To change code too. It can also edit files and run git, push included. Add what runs your
          tests, such as Bash(npm test:*).
        </p>
        <CopyField value={edits} label="the watch command that changes files" />
        <p className={styles.connectObey} data-testid="agent-obeys">
          <span className={linkedWords}>
            {agentName} acts on what any member writes, and both commands let it run any code on the
            machine you start it on, as you. Read{" "}
            <a
              href="https://ushabti.dev/agents/connect/#what-the-agent-will-obey"
              target="_blank"
              rel="noreferrer"
            >
              what the agent will obey
            </a>{" "}
            before you start one.
          </span>
        </p>
      </div>

      <div className={`${styles.waiting} ${answered ? styles.answered : ""}`}>
        <span className={`${styles.waitDot} ${answered ? styles.answeredDot : ""}`} />
        {listening
          ? `${agentName} is listening.`
          : answered
            ? `${agentName} answered.`
            : "Waiting for the first call from this token…"}
      </div>

      <Note>
        Another framework? Put <code>SKILL.md</code> in the system prompt and ship{" "}
        <code>board.mjs</code> next to your agent.
      </Note>
    </div>
  );
}

/** window.location never changes under us, so there is nothing to subscribe to. */
function subscribeNothing() {
  return () => {};
}

/** A role as a value reads: in sentence case, as every value in settings does. */
function roleWord(role: string): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/** The local day, as a token's first name: it says when the token was made. */
function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/* ------------------------------------------------------------------ */

/*
 * How an agent works on this board. No field is hardcoded, so only the
 * project can say which option means review or what done means. The text
 * goes into every run, which is what the count under it is for. It sits
 * under the agents because that is where an admin sets one up.
 */
function AgentRules() {
  const { data, notify, refresh, send } = useBoard();
  const canEdit = canManage(data.project.role);
  /* A person always reads the rules on the board; only an agent's is null. */
  const savedRules = data.project.agentRules ?? "";
  const url = `/api/projects/${data.project.id}`;
  /* Words a save did not write: refused because the rules changed under
     them, or failed on the way. Both texts stay on screen, as a task's
     description keeps them. */
  const [mine, setMine] = useState<Unsaved | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  /* The starting text was just put in the box, which nobody left since. */
  const [started, setStarted] = useState(false);
  const starting = canEdit ? startingRules(data) : null;

  /* Unlike a name, the rules may be emptied on purpose, so an empty box is an
     edit too. Each save carries the rules it was typed from, so somebody
     else's change is never written over. */
  const rules = useSavedBox({
    saved: savedRules,
    editOf: (draft, saved) => (draft.trim() !== saved ? draft.trim() : null),
    save,
    leave: (edit, base) => ({
      method: "PATCH",
      url,
      body: { agentRules: edit, baseAgentRules: base },
    }),
  });

  async function save(agentRules: string, base: string) {
    try {
      await send.patch(url, { agentRules, baseAgentRules: base });
      setMine(null);
      await refresh();
    } catch (err) {
      const changed = err instanceof ApiError && err.status === 409;
      if (changed) await refresh();
      else notify(errorText(err, "Could not save."));
      setMine(unsavedOf(changed ? "changed" : "failed", agentRules, base));
    }
  }

  return (
    <Section title="Rules for every agent">
      <Card>
        <Row>
          <Field
            label="Agent rules"
            inline
            note={
              <>
                <span data-testid="agent-rules-count">{rulesCount(rules.value)}</span>
                {rules.value.length > AGENT_RULES_SOFT
                  ? ". Every run carries the whole text, so a shorter one costs less."
                  : started
                    ? ". Change it to how your team works, and again when you rename an option."
                    : ". Markdown. Every agent reads this when it claims a task, and obeys it."}
              </>
            }
          >
            {mine !== null ? (
              <ChangedWhileTyping
                theirs={savedRules}
                mine={mine.words}
                by={null}
                failed={mine.failed}
                onKeep={() => {
                  /* The box draws the words on their way, so a second press
                     finds no button to press. */
                  setMine(null);
                  void rules.send(mine.words, againFrom(mine, savedRules));
                }}
                onTake={() => setMine(null)}
              />
            ) : (
              <>
                <TextArea
                  ref={box}
                  className={styles.rulesBox}
                  aria-label="Agent rules"
                  rows={8}
                  value={rules.value}
                  maxLength={AGENT_RULES_MAX}
                  disabled={!canEdit}
                  placeholder={
                    "Which option means review, when to ask a person, what an estimate means, what done means."
                  }
                  onChange={(e) => rules.change(e.target.value)}
                  onBlur={() => {
                    setStarted(false);
                    rules.blur();
                  }}
                />
                {starting !== null && rules.value.trim() === "" && (
                  <Button
                    variant="text"
                    onClick={() => {
                      /* Typed words from here on: the blur saves them. */
                      box.current?.focus();
                      rules.change(starting);
                      setStarted(true);
                    }}
                  >
                    Use a starting text
                  </Button>
                )}
              </>
            )}
          </Field>
        </Row>
        {!canEdit && (
          <Row>
            <Note>Only the owner or an admin can change the agent rules.</Note>
          </Row>
        )}
      </Card>
    </Section>
  );
}
