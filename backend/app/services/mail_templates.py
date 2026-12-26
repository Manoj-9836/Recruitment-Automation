"""HireFlow transactional mail. Dynamic content stays selectable when images are blocked."""
from dataclasses import dataclass
from email.message import EmailMessage
from html import escape
from ipaddress import ip_address
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from app.core.config import get_settings

ART = Path(__file__).with_name("mail_art")
INK = "#19192e"
PURPLE = "#5732af"
PAPER = "#fcfaf8"
TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"'


def e(value):
    return escape(str(value), quote=True)


def safe_url(value):
    url = urlsplit(value)
    local = url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1", "::1"}
    development_network = False
    if url.scheme == "http" and url.hostname:
        try:
            address = ip_address(url.hostname)
        except ValueError:
            pass
        else:
            development_network = get_settings().app_env.lower() in {"dev", "development"} and address.is_private
    if (not local and not development_network and url.scheme != "https") or not url.hostname or url.username or url.password:
        raise ValueError("A secure destination URL is required.")
    return value


def portal_link(base, *, fragment="", **params):
    parsed = urlsplit(safe_url(base))
    query = dict(parse_qsl(parsed.query))
    query.update({k:v for k,v in params.items() if v})
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path or "/", urlencode(query), fragment))


@dataclass(frozen=True)
class MailBody:
    text: str
    html: str
    theme: str

    def message(self, sender, recipient, subject):
        message = EmailMessage()
        message["From"], message["To"] = sender, recipient
        if self.theme == "timeline":
            message["Reply-To"] = sender
        message["Subject"] = " ".join(subject.splitlines())
        message.set_content(self.text)
        message.add_alternative(self.html, subtype="html")
        html_part = message.get_payload()[-1]
        for image in (self.theme, "footer"):
            html_part.add_related((ART / (image + ".jpg")).read_bytes(), maintype="image", subtype="jpeg",
                                  cid=f"<{image}@hireflow>", disposition="inline")
        return message


def button(label, url, color="#ffb43c"):
    foreground = "#171727" if color == "#ffb43c" else "#ffffff"
    return (f'<a href="{e(safe_url(url))}" style="display:inline-block;background:{color};color:{foreground};'
            f'border:1px solid {color};border-radius:12px;padding:12px 22px;text-decoration:none;'
            f'font-weight:bold;font-size:15px;">{e(label)} &nbsp; &#8594;</a>')


def divider(title):
    return (f'<table {TABLE} style="margin:21px 0 14px"><tr><td width="25%"><hr style="border:0;'
            f'border-top:1px solid #dbd8df"></td><td align="center" style="font-size:17px;font-weight:bold;'
            f'padding:0 6px">{e(title)}</td><td width="25%"><hr style="border:0;border-top:1px solid #dbd8df"></td></tr></table>')


def greeting(name):
    return f'Hello <span style="color:#ec9220">{e(name)}</span>,'


def shell(theme, title_html, content, text, *, closing=None):
    if closing is None:
        closing = "Build a better hiring journey" if theme == "assignment" else "Happy Hiring!"
    html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>HireFlow</title><style>@media(max-width:500px){{.pad{{padding:12px 16px!important}}.outer{{padding:0!important}}
.stack{{display:block!important;width:auto!important;text-align:left!important;padding:8px!important}}}}</style></head>
<body style="margin:0;padding:0;background:#efede9;font-family:Arial,Helvetica,sans-serif;color:{INK}">
<table {TABLE} bgcolor="#efede9"><tr><td class="outer" align="center" style="padding:20px 8px">
<!--[if mso]><table role="presentation" width="640" align="center"><tr><td><![endif]-->
<table {TABLE} align="center" bgcolor="{PAPER}" style="max-width:640px;background:{PAPER};color:{INK};border-radius:14px;overflow:hidden">
<tr><td><img src="cid:{theme}@hireflow" width="640" alt="HireFlow · Streamline · Hire · Grow" style="display:block;width:100%;height:auto;color:#ffffff;background:#292837"></td></tr>
<tr><td class="pad" style="padding:4px 30px 12px;font-size:16px;line-height:1.45;word-break:break-word">
<h1 style="font-size:30px;letter-spacing:-1px;line-height:1.15;margin:6px 0 16px">{title_html}</h1>{content}
<table {TABLE} style="margin-top:16px;border-top:1px solid #ddd9df;font-size:13px"><tr>
<td style="padding-top:14px">Best regards,<br><strong>HireFlow Team</strong></td>
<td align="right" style="padding-top:14px"><i>{closing}</i> &nbsp;<span style="color:#8956d9">&#9829;</span></td></tr></table></td></tr>
<tr><td><img src="cid:footer@hireflow" width="640" alt="" style="display:block;width:100%;height:auto"></td></tr>
</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>"""
    return MailBody(text + "\n\nBest regards,\nHireFlow Team", html, theme)


def summary_card(title, subtitle, badge=""):
    return f"""<table {TABLE} bgcolor="#f1edf6" style="border-radius:13px;background:#f1edf6;margin:16px 0">
<tr><td style="padding:17px;border-left:5px solid #7761a6"><strong style="font-size:18px">{e(title)}</strong>
<br><span style="font-size:14px">{e(subtitle)}</span></td><td align="right" style="padding:12px;font-size:13px">{e(badge)}</td></tr></table>"""


def details_grid(details):
    cells = [f'<td width="50%" valign="top" style="padding:8px 12px;border-left:2px solid #e6e1eb">'
             f'<span style="font-size:13px;color:#535266">{e(k)}</span><br><b>{e(v)}</b></td>' for k,v in details if v]
    return f'<table {TABLE}>' + ''.join('<tr>'+''.join(cells[i:i+2])+'</tr>' for i in range(0,len(cells),2)) + '</table>'


def assignment_email(name, role, details, stages, url, instruction, *, candidate=None, applicant_count=0, setup=False, dashboard=None):
    intro = f'You have been assigned {"a candidate for the" if candidate else "the"} <strong>{e(role)}</strong> role.'
    summary = summary_card(role, details.get("Department") or "Recruiter assignment", details.get("Location") or "")
    fields = [(k,details.get(k)) for k in ("Application deadline","Location","Work type","Status")]
    person, address = candidate if candidate else ("", "")
    label = "Assigned candidate" if candidate else "Assigned stages"
    title = person if candidate else stages
    subtitle = address if candidate else f'{applicant_count} applicant{"s" if applicant_count != 1 else ""} on file'
    if candidate:
        fields.append(("Assigned stages", stages))
    card = f"""<table {TABLE} bgcolor="#292837" style="margin:18px 0;border-radius:12px;color:#ffffff;background:#292837"><tr>
<td class="stack" style="padding:17px"><small>{label}</small><br><strong>{e(title)}</strong><br><small>{e(subtitle)}</small></td>
<td class="stack" align="right" style="padding:12px">{button("View candidate" if candidate else "View role",url,"#454452")}</td></tr></table>"""
    html = f'<p>{intro}</p>{summary}{divider("Assignment details")}{details_grid(fields)}{card}<p>{e(instruction)}</p>'
    html += f'<p align="center">{button("Set up account" if setup else "Go to dashboard",url)}</p>'
    plain = [f"Hello {name},", *(f"{k}: {v}" for k,v in details.items() if v), f"Assigned stages: {stages}"]
    if candidate:
        plain.append(f"Assigned candidate: {person} · {address}")
    plain.extend([instruction, url])
    if setup and dashboard:
        plain.append(f"After setup, sign in: {dashboard}")
    return shell("assignment", greeting(name), html, "\n".join(plain))


def shortlist_email(name, role, email, url):
    instruction = "Set up your candidate account within 48 hours to access your assessments."
    html = (f'<p>You have been shortlisted for the <strong>{e(role)}</strong> role.</p>'
            + summary_card(role, "Candidate portal", "Shortlisted") + divider("Your portal access")
            + details_grid([("Candidate",name),("Sign-in email",email)]) + f'<p>{instruction}</p>'
            + f'<p align="center">{button("Set up candidate account",url)}</p>')
    return shell("assignment", greeting(name), html, f"Hello {name},\nYou have been shortlisted for {role}.\nSign-in email: {email}\n{instruction}\n{url}")


def screening_access_email(name, role, email, url, tests, *, setup_required):
    rows = "".join(
        f'<tr><td style="padding:9px 12px;border-bottom:1px solid #e6e1eb"><b>{e(index)}. {e(title)}</b>'
        f'<br><span style="font-size:13px;color:#535266">{e(count)} questions</span></td></tr>'
        for index, (title, count) in enumerate(tests, start=1)
    )
    instruction = (
        "Create your candidate portal password using the secure link below."
        if setup_required
        else "Sign in to your candidate portal to begin your assigned tests."
    )
    action = "Set up candidate account" if setup_required else "Open candidate portal"
    html = (
        f'<p>Congratulations! You have passed the initial résumé screening for '
        f'<strong>{e(role)}</strong> and have been invited to the next stage.</p>'
        + summary_card(role, "Candidate screening", "Congratulations")
        + divider("Your assigned tests")
        + f'<table {TABLE} bgcolor="#ffffff" style="border:1px solid #e6e1eb;border-radius:12px">{rows}</table>'
        + f'<p>{e(instruction)}</p>'
        + details_grid([("Sign-in email", email)])
        + f'<p align="center">{button(action, url)}</p>'
        + '<p style="font-size:13px;color:#535266">The test portal will explain camera and microphone checks before you begin. '
        "Those checks create review flags only; they do not automatically decide your application.</p>"
    )
    plain = [
        f"Hello {name},",
        f"Congratulations! You passed the initial résumé screening for {role}.",
        "Your assigned tests:",
        *(f"{index}. {title} ({count} questions)" for index, (title, count) in enumerate(tests, start=1)),
        f"Sign-in email: {email}",
        instruction,
        url,
    ]
    return shell("assignment", greeting(name), html, "\n".join(plain))


def hired_email(name, role):
    welcome = "Congratulations and welcome to the team!"
    thanks = (
        "We enjoyed getting to know you during the interview process. "
        "We’re excited to work with you and look forward to your first day."
    )
    html = (
        f"<p><strong>{welcome}</strong></p>"
        f"<p>Thank you for accepting our offer for the <strong>{e(role)}</strong> position.</p>"
        f"<p>{thanks}</p>"
    )
    plain = (
        f"Hello {name},\n\n{welcome}\n\n"
        f"Thank you for accepting our offer for the {role} position.\n\n{thanks}"
    )
    return shell("assignment", greeting(name), html, plain, closing="See you soon!")


def application_decision_email(name, role):
    decision = (
        "After reviewing your application, we have decided to move forward with another "
        "candidate whose skills more closely match our current requirements."
    )
    thanks = "We appreciate the time you took to apply and wish you all the best in your job search."
    html = (
        f"<p>Thank you for your interest in the <strong>{e(role)}</strong> position.</p>"
        f"<p>{decision}</p><p>{thanks}</p>"
    )
    plain = (
        f"Hello {name},\n\nThank you for your interest in the {role} position.\n\n"
        f"{decision}\n\n{thanks}"
    )
    return shell("assignment", greeting(name), html, plain, closing="Thank you for applying")


def screening_submission_email(name, role):
    message = (
        f"Your screening tests for {role} have been submitted and sent for evaluation. "
        "Our recruiters will contact you if you meet the requirements."
    )
    html = (
        f'<p>Your screening tests for <strong>{e(role)}</strong> have been submitted and sent for evaluation.</p>'
        + summary_card("Tests submitted", "Your tests are now being evaluated.", "Submitted")
        + f'<p>Our recruiters will contact you if you meet the requirements.</p>'
    )
    plain = f"Hello {name},\n{message}"
    return shell("timeline", greeting(name), html, plain)


def timeline_email(name, candidate, role, heading, intro, date, time, sessions, url, *, join_label="Join Zoom", action="View interview details", note="View the interview details in your HireFlow dashboard."):
    rows, lines = [], [heading, f"Hi {name},", intro, f"Candidate: {candidate}", f"Role: {role}", f"When: {date} {time}"]
    for title, description, status, *links in sessions:
        join = ""
        if links and links[0]:
            link = safe_url(links[0])
            join = f'<br><a style="color:{PURPLE};font-weight:bold" href="{e(link)}">{e(join_label)}</a>'
        lines.append(f"{title}: {description} · {status}" + (f"\n{join_label}: {link}" if join else ""))
        if len(links) > 1 and links[1]:
            calendar = safe_url(links[1])
            join += f' &nbsp; <a style="color:{PURPLE}" href="{e(calendar)}">Add to Google Calendar</a>'
            lines.append(f"Add to Google Calendar: {calendar}")
        rows.append(f"""<tr><td valign="middle" width="22" style="color:{PURPLE};font-size:18px">&#9679;</td>
<td style="border:1px solid #dedbe1;border-radius:10px;padding:10px 12px"><table {TABLE}><tr>
<td style="font-size:14px"><b>{e(title)}</b><br>{e(description)}{join}</td><td align="right" style="padding-left:5px">
<span style="font-size:11px;color:#50368a;background:#ece6f6;padding:5px 8px;border-radius:14px">{e(status)}</span></td></tr></table></td></tr>
<tr><td height="6" colspan="2"></td></tr>""")
    html = (f'<p style="font-size:20px">Hi <strong style="color:#ec9220">{e(name)}</strong>,</p><p>{e(intro)}</p>'
            + summary_card(candidate,role," · ".join(filter(None,(date,time)))) + divider("Interview schedule")
            + f'<table {TABLE}>{"".join(rows)}</table><table {TABLE} bgcolor="#ede8f5" style="margin-top:12px;border-radius:12px">'
            + f'<tr><td align="center" style="padding:14px;font-size:14px">{e(note)}<br><br>{button(action,url,"#292837")}</td></tr></table>')
    return shell("timeline", e(heading), html, "\n".join([*lines,note,f"{action}: {url}"]))
