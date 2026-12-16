/**
 * @package   AkeebaEngage
 * @copyright Copyright (c)2020-2025 Nicholas K. Dionysopoulos / Akeeba Ltd
 * @license   GNU General Public License version 3, or later
 */

"use strict";

if (typeof akeeba == "undefined")
{
    var akeeba = {};
}

if (typeof akeeba.Engage == "undefined")
{
    akeeba.Engage = {};
}

if (typeof akeeba.Engage.Comments == "undefined")
{
    akeeba.Engage.Comments = {};
}

akeeba.Engage.Comments.getAssetIdFromEvent = function (e)
{
    var clickedElement = e.currentTarget;

    if (clickedElement === null)
    {
        return 0;
    }

    return clickedElement.dataset["akengageid"] ?? 0;
};

/**
 * Is this node an element, whichever document it belongs to?
 *
 * The contents of an IFRAME belong to that IFRAME's own document, made in another JavaScript realm. `node instanceof
 * HTMLElement` is answered by this realm, which has never seen the node, and says no — which is how "obviously
 * correct" code quietly does nothing at all inside an IFRAME. The type is carried by the node itself, so it is read
 * from there.
 *
 * @param   {*}  node  The node to look at
 *
 * @return  boolean
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.isElement = function (node)
{
    return !!node && node.nodeType === 1;
};

/**
 * Is this node a whole document, whichever window it belongs to? See isElement().
 *
 * @param   {*}  node  The node to look at
 *
 * @return  boolean
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.isDocument = function (node)
{
    return !!node && node.nodeType === 9;
};

/**
 * Is this node a FORM element, whichever document it belongs to? See isElement().
 *
 * @param   {*}  node  The node to look at
 *
 * @return  boolean
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.isForm = function (node)
{
    return akeeba.Engage.Comments.isElement(node)
        && String(node.nodeName).toLowerCase() === "form";
};

/**
 * In-place editing of a comment.
 *
 * Clicking "Edit" used to take the visitor away to the comment's edit page. That same page — the ACL-checked
 * task=comment.edit, with the site template's chrome switched off by tmpl=component — is instead loaded into an IFRAME
 * inserted in the comment itself: the discussion stays in sight, and cancelling only removes the IFRAME and puts the
 * original comment back, without a trip to the server. The server and the edit page still do the heavy lifting, the
 * WYSIWYG editor included. What is done here:
 *
 *  - one IFRAME at a time, replacing the comment it edits;
 *  - the height of the IFRAME kept in sync with its contents;
 *  - noticing that the comment was saved (the edit form is gone from the IFRAME) and reloading the page as the
 *    standalone edit page used to, carrying the confirmation message over to the reloaded page; and
 *  - noticing that the page could not be edited at all, and offering a way out of the IFRAME.
 */
akeeba.Engage.Comments.editing = null;

akeeba.Engage.Comments.editFrameClass = "akengage-comment-edit-frame";

akeeba.Engage.Comments.editButtonClass = "akengage-comment-edit-btn";

/**
 * The icons of the Save and Cancel buttons of the in-place editor, in the style the templates use for the icons of
 * their own comment buttons (Font Awesome).
 *
 * @var    string
 * @since  3.6.0-fork
 */
akeeba.Engage.Comments.saveButtonIcon = "fa fa-check";

/** @see akeeba.Engage.Comments.saveButtonIcon @since  3.6.0-fork */
akeeba.Engage.Comments.cancelButtonIcon = "fa fa-times";

/**
 * How long the WYSIWYG editor inside the IFRAME is given to load before it is given up on; see rescueStuckEditor().
 * It is normally up in a few hundred milliseconds.
 *
 * @var    integer  Milliseconds
 * @since  3.6.0-fork
 */
akeeba.Engage.Comments.editorPatience = 3500;

/**
 * The attributes of the <html> element which site templates use to say which colour scheme they are showing. They are
 * copied to the page loaded in the IFRAME, which cannot read them from its own document. Add to this list if your
 * template uses another attribute.
 *
 * @type  string[]
 */
akeeba.Engage.Comments.themeAttributes = [
    "data-theme",
    "data-bs-theme",
    "data-color-scheme",
    "data-color-scheme-os"
];

/**
 * Builds the URL of the chrome-less edit page of a comment.
 *
 * @param   int|string  id  The comment ID
 *
 * @return  URL
 */
akeeba.Engage.Comments.buildEditUrl = function (id)
{
    /**
     * The akeeba.Engage.Comments.editURL script option key comes from the
     * components/com_engage\View\Comments\Html.php file.
     */
    const url = new URL(
        atob(Joomla.getOptions("akeeba.Engage.Comments.editURL")).replace("__ID__", id),
        window.location.origin
    );

    url.searchParams.set("returnurl", btoa(atob(url.searchParams.get("returnurl")).replaceAll("__ID__", id)));

    return url;
};

/**
 * Builds the URL of the edit page of a comment as it is loaded inside the IFRAME: without the chrome of the site
 * template, i.e. without menus, banners and the like.
 *
 * @param   int|string  id  The comment ID
 *
 * @return  URL
 */
akeeba.Engage.Comments.buildFrameUrl = function (id)
{
    const url = akeeba.Engage.Comments.buildEditUrl(id);

    // The site template must not decorate the edit form; see the hidden field in the edit form's template
    url.searchParams.set("tmpl", "component");

    // The page in the IFRAME cannot guess how the site template chooses its colours, so they are passed to it
    const theme = {};

    akeeba.Engage.Comments.themeAttributes.forEach(function (name)
    {
        const value = document.documentElement.getAttribute(name);

        if (value)
        {
            theme[name] = value;
        }
    });

    try
    {
        if (Object.keys(theme).length)
        {
            url.searchParams.set("akengage_theme", btoa(JSON.stringify(theme)));
        }
    }
    catch (e)
    {
        // The page in the IFRAME will use the colours the site template gives it by default
    }

    return url;
};

/**
 * Is the visitor in the middle of editing a comment?
 *
 * @return  boolean
 */
akeeba.Engage.Comments.isEditing = function ()
{
    return akeeba.Engage.Comments.editing !== null;
};

/**
 * Has the visitor changed the comment in the IFRAME?
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  boolean
 */
akeeba.Engage.Comments.editorIsDirty = function (editor)
{
    if (editor.isDirty)
    {
        return true;
    }

    if (!editor.form || (editor.initialBody === null))
    {
        return false;
    }

    const bodyField = editor.form.querySelector('[name="jform[body]"]');

    if (!bodyField)
    {
        return false;
    }

    return bodyField.value !== editor.initialBody;
};

/**
 * Removes the IFRAME, putting the original comment back on the screen.
 *
 * @param   boolean  ignoreDirty     Do not warn about unsaved changes; used when another comment is opened after the
 *                                   visitor was asked about the one they were already editing.
 * @param   boolean  restoreComment  Put the comment back on the screen (default). False leaves it hidden and keeps the
 *                                   room the editor had, for the moment between a saved comment and the page reload.
 *
 * @return  boolean  Can the caller proceed? A false return means that the visitor chose to keep editing.
 */
akeeba.Engage.Comments.closeEditor = function (ignoreDirty, restoreComment)
{
    const editor = akeeba.Engage.Comments.editing;

    if (!editor)
    {
        return true;
    }

    if (!ignoreDirty && akeeba.Engage.Comments.editorIsDirty(editor))
    {
        if (!confirm(Joomla.Text._("COM_ENGAGE_COMMENTS_EDIT_UNSAVED_CONFIRM")))
        {
            return false;
        }
    }

    akeeba.Engage.Comments.editing = null;

    if (editor.saveButton)
    {
        // The editor is gone; the next one to open must not inherit the label this one had been given
        editor.saveButton.removeAttribute("data-akengage-pending");
    }

    editor.observers.forEach(function (observer)
    {
        try
        {
            observer.disconnect();
        }
        catch (e)
        {
            // Nothing else to do
        }
    });

    if (editor.interval)
    {
        window.clearInterval(editor.interval);
    }

    ["submitTimer", "revertTimer", "revealTimer"].forEach(function (which)
    {
        if (!editor[which])
        {
            return;
        }

        /*
         * The Save button waits a moment before the button inside the IFRAME is clicked, so that the browser has time
         * to show the visitor that their comment is on its way. Once the editor is gone that click must not happen: it
         * would submit a form nobody is looking at, and leave a remembered comment to turn up in the reply form of a
         * comment nobody was replying to.
         */
        window.clearTimeout(editor[which]);
        editor[which] = null;
    });

    if (editor.resizeHandler)
    {
        window.removeEventListener("resize", editor.resizeHandler);
    }

    const frameParent = editor.iframe ? editor.iframe.parentNode : null;
    const frozenHeight = editor.iframe ? (parseFloat(editor.iframe.style.height) || 0) : 0;

    if (editor.iframe && editor.iframe.parentNode)
    {
        editor.iframe.parentNode.removeChild(editor.iframe);
    }

    if (editor.errorBox && editor.errorBox.parentNode)
    {
        editor.errorBox.parentNode.removeChild(editor.errorBox);
    }

    editor.errorBox = null;

    if (restoreComment === false)
    {
        /*
         * The comment has been saved and the article is on its way. Showing the comment of before for the half second
         * that takes reads as the edit having been lost, so the room the editor had is kept instead: nothing below the
         * comment moves, the placeholder goes on spinning, and the buttons stay where they are.
         */
        if (frameParent && frozenHeight > 0)
        {
            frameParent.style.setProperty("min-height", Math.ceil(frozenHeight) + "px", "important");
        }

        if (editor.body)
        {
            editor.body.classList.add("d-none");
            editor.body.style.display = "none";
        }
    }
    else
    {
        akeeba.Engage.Comments.hideLoadingPlaceholder(editor);

        if (editor.body)
        {
            editor.body.classList.remove("d-none");
            editor.body.style.display = "";
        }

        akeeba.Engage.Comments.removeEditorToolbar(editor);
    }

    return true;
};

/**
 * How far down the contents of the page inside the IFRAME actually reach.
 *
 * The body is not asked how tall it is, its children are asked where they end: a body may be forced to be taller than
 * its contents — "body { min-height: 100vh }" is in every second style sheet, and inside an IFRAME "vh" is the height
 * of the IFRAME itself — and asking the box which is about to be resized would return an answer taller than the last,
 * for ever.
 *
 * @param   object      frameWindow  The window of the IFRAME
 * @param   DOMElement  body         The body of the page inside the IFRAME
 *
 * @return  integer  Pixels, or 0 when nothing has been laid out to measure
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.measureFrameContents = function (frameWindow, body)
{
    let deepest = 0;
    let scrollTop = 0;

    try
    {
        scrollTop = frameWindow ? (frameWindow.pageYOffset || 0) : 0;
    }
    catch (e)
    {
        scrollTop = 0;
    }

    [].slice.call(body.children).forEach(function (child)
    {
        let rect;

        try
        {
            rect = child.getBoundingClientRect();
        }
        catch (e)
        {
            return;
        }

        if (!rect)
        {
            return;
        }

        // A box which overflows its own bottom edge still has to be seen: take whichever edge is lower
        const edge = Math.max(rect.bottom || 0, (rect.top || 0) + (rect.height || 0)) + scrollTop;

        if (edge > deepest)
        {
            deepest = edge;
        }
    });

    return Math.ceil(deepest);
};

/**
 * Asks for a measurement again in a moment, so that it can be told whether the page inside the IFRAME has finished
 * deciding how tall it is; see syncEditorHeight(). A new height restarts the wait.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.armEditorReveal = function (editor)
{
    if (editor.revealTimer)
    {
        window.clearTimeout(editor.revealTimer);
    }

    editor.revealTimer = window.setTimeout(function ()
    {
        editor.revealTimer = null;

        akeeba.Engage.Comments.syncEditorHeight(editor);
    }, 150);
};

/**
 * Adjusts the height of the IFRAME to the height of its contents, and shows the editor once that height is settled.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 */
akeeba.Engage.Comments.syncEditorHeight = function (editor)
{
    // A submission is on its way: the IFRAME is off the screen until the answer of the server is there
    if (editor.stowed)
    {
        return;
    }

    const iframe = editor.iframe;

    if (!iframe || !iframe.contentDocument)
    {
        return;
    }

    /**
     * How tall the page inside the IFRAME wants to be, or 0 when there is nothing there worth a height of its own.
     *
     * What the CONTENTS need, never how tall the body happens to be: a template which says "body { min-height: 100vh }"
     * would grow the IFRAME for ever to satisfy a rule about the IFRAME itself. Nothing laid out at all, on the other
     * hand, is no reason to leave the body alone.
     */
    const measure = function ()
    {
        const body = iframe.contentDocument ? iframe.contentDocument.body : null;

        if (!akeeba.Engage.Comments.isElement(body))
        {
            return 0;
        }

        const contents = akeeba.Engage.Comments.measureFrameContents(iframe.contentWindow, body);

        let wanted = contents > 0 ? contents : (body.scrollHeight || 0);

        try
        {
            const style = iframe.contentWindow.getComputedStyle(body);

            wanted += (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
        }
        catch (e)
        {
            // Nothing else to do
        }

        /*
         * A page with nothing on it is not worth a height of its own: leave the IFRAME as it is, and let
         * checkEditorHealth() decide after a while whether it ever will be.
         */
        if (wanted <= 40)
        {
            return 0;
        }

        // Exactly as tall as its contents, not a pixel more: a scrollbar inside the IFRAME is a failure of this measure
        return Math.min(Math.ceil(wanted), 6000);
    };

    let height = measure();

    if (height === 0)
    {
        return;
    }

    /*
     * Nothing of the editor has been seen yet, and this is the moment to be patient. When the load event comes the page
     * inside the IFRAME is not settled: the WYSIWYG editor is still coming up, the style sheets and the fonts of the
     * site are on their way, and an unstyled page is a tall one. Shown then, the rectangle collapses a moment later,
     * in front of the visitor. So the editor is shown only once its height has stopped moving for 150 ms, and then
     * once only, at the height it is going to keep; the comment has not been taken away in the meantime, so nothing
     * has moved.
     *
     * A page which will not settle is no reason to leave the visitor staring at their own comment: 1600 ms after the
     * button was pressed the editor is shown as it is, settled or not. checkEditorHealth() watches over a page which
     * never has anything on it at all.
     */
    if (!editor.revealed && (height !== editor.candidateHeight))
    {
        if ((Date.now() - editor.startedAt) < 1600)
        {
            editor.candidateHeight = height;

            akeeba.Engage.Comments.armEditorReveal(editor);

            return;
        }
    }

    /*
     * The room the contents want is not the room they take until they have been given it: whatever is sized to the
     * height of the IFRAME — "100vh", or a box which fills what holds it — can only be measured once the IFRAME has
     * that height. So the height is put on, the page read again, and so on until the two agree.
     *
     * All of it in this one turn of the event loop with the IFRAME still transparent: the browser paints nothing
     * between the measurements, so the editor is seen once, at the height it keeps, rather than at each of the heights
     * it tried on the way there.
     */
    for (let pass = 0; pass < 3; pass++)
    {
        const standing = parseFloat(iframe.style.height) || 0;

        if (Math.abs(standing - height) > 0.5)
        {
            // Important, because that is how styleEditorFrame() set the height in the first place, and a template
            // may well have its own ideas about how tall an IFRAME should be
            iframe.style.setProperty("height", height + "px", "important");
        }

        const again = measure();

        if ((again === 0) || (Math.abs(again - height) <= 0.5))
        {
            break;
        }

        height = again;
    }

    const current = parseFloat(iframe.style.height) || 0;

    if (Math.abs(current - height) > 0.5)
    {
        // Important, because that is how styleEditorFrame() set the height in the first place, and a template may
        // well have its own ideas about how tall an IFRAME should be
        iframe.style.setProperty("height", height + "px", "important");
    }

    /*
     * A page worth looking at has to be seen, whether its height is news or the very height the IFRAME already had —
     * which is what happens when the server sends the same form back after rejecting the comment, stowFrame() having
     * left the height alone.
     */
    akeeba.Engage.Comments.revealEditor(iframe, editor);
};

/**
 * Shows the IFRAME and takes the comment out of the way, the first time the editor has a height.
 *
 * Both happen in one go, on purpose: hiding the comment while the IFRAME is still an empty box would leave the visitor
 * looking at the hole where their comment used to be, and the box growing to its real height afterwards would make the
 * comment jump about.
 *
 * @param   object      iframe  The IFRAME
 * @param   object      editor  The editor object returned by openEditor()
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.revealEditor = function (iframe, editor)
{
    iframe.style.setProperty("opacity", "1", "important");

    /*
     * The room between the head of the comment and the editor, given here rather than in styleEditorFrame() so that it
     * comes and goes with the editor itself: the comment is not shoved down by a margin while its editor is still on
     * its way. showLoadingPlaceholder() gives the placeholder the same margin, which is why nothing moves when the
     * editor is stowed away for the answer of the server.
     */
    iframe.style.setProperty("margin-top", ".25rem", "important");

    // stowFrame() made it unclickable and took it out of the flow; what is on the screen now is meant to be used
    iframe.style.removeProperty("pointer-events");

    akeeba.Engage.Comments.showFrame(editor);

    if (editor)
    {
        akeeba.Engage.Comments.hideLoadingPlaceholder(editor);
    }

    if (editor && editor.saveButton)
    {
        // There is a page to be seen again, so the button may go back to saying what it does
        editor.saveButton.removeAttribute("data-akengage-pending");
    }

    if (!editor || editor.revealed)
    {
        return;
    }

    editor.revealed = true;

    if (editor.body)
    {
        editor.body.classList.add("d-none");
        editor.body.style.display = "none";
    }
};

/**
 * Puts the IFRAME back in the flow after stowFrame() took it out.
 *
 * "block", and not merely the absence of a display: an IFRAME is an inline element by default, which makes it a glyph
 * on a line of its own and leaves the descent of that line — some ten pixels — empty underneath it. The rule of
 * styleEditorFrame() has to be put back, not just un-hidden.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.showFrame = function (editor)
{
    if (editor.iframe)
    {
        editor.iframe.style.setProperty("display", "block", "important");
    }
};

/**
 * The style sheet of the "your comment is on its way" placeholder, added to the page the first time it is needed.
 *
 * It is written out here rather than shipped in the component's style sheet because a @keyframes rule cannot be
 * written inline, and because the placeholder is the only thing the visitor has to look at while the server thinks: it
 * has to work whatever the site template decides to load.
 *
 * Its margin-top repeats the .25rem given to the IFRAME by revealEditor(); the two must agree, or the page moves by a
 * quarter of a rem the moment the editor is stowed away and the placeholder brought out.
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.ensureLoadingStyles = function ()
{
    const styleId = "akengage-comment-edit-loading-style";

    if (document.getElementById(styleId))
    {
        return;
    }

    const style = document.createElement("style");

    style.setAttribute("id", styleId);

    style.textContent = ""
        + "@keyframes akengage-comment-edit-spin{to{transform:rotate(360deg)}}"
        + ".akengage-comment-edit-loading{display:flex;align-items:center;justify-content:center;"
        + "box-sizing:border-box;width:100%;min-height:4rem;color:inherit;"
        + "margin:.25rem 0 0 0;}"
        + ".akengage-comment-edit-loading>.akengage-comment-edit-loading-spinner{"
        + "display:inline-block;width:1.25rem;height:1.25rem;margin-right:.5rem;box-sizing:border-box;"
        + "border:2px solid currentColor;border-right-color:transparent;border-radius:50%;"
        + "animation:akengage-comment-edit-spin .8s linear infinite;}"
        + "@media (prefers-reduced-motion:reduce){"
        + ".akengage-comment-edit-loading>.akengage-comment-edit-loading-spinner{"
        + "animation:none;border-right-color:currentColor;}}";

    (document.head || document.documentElement).appendChild(style);
};

/**
 * Puts a spinning wheel and a word of explanation where the editor was, while the server is working.
 *
 * It takes the exact room the IFRAME had, in the same place in the document, so that nothing around the comment moves
 * when the editor is stowed away. It says what it is doing out loud too (role="status"), for the visitor who is told
 * about the screen rather than shown it.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.showLoadingPlaceholder = function (editor)
{
    const parent = editor.iframe && editor.iframe.parentNode
        ? editor.iframe.parentNode
        : (editor.body ? editor.body.parentNode : null);

    if (!parent)
    {
        return;
    }

    akeeba.Engage.Comments.ensureLoadingStyles();

    if (!editor.loadingPlaceholder)
    {
        const placeholder = document.createElement("div");

        placeholder.className = "akengage-comment-edit-loading";
        placeholder.setAttribute("role", "status");
        placeholder.setAttribute("aria-live", "polite");

        const spinner = document.createElement("span");

        spinner.className = "akengage-comment-edit-loading-spinner";
        spinner.setAttribute("aria-hidden", "true");

        placeholder.appendChild(spinner);
        placeholder.appendChild(
            document.createTextNode(Joomla.Text._("COM_ENGAGE_COMMENTS_FORM_BTN_SUBMIT_PLEASE_WAIT"))
        );

        parent.insertBefore(placeholder, editor.iframe && editor.iframe.parentNode === parent ? editor.iframe : null);

        editor.loadingPlaceholder = placeholder;
    }

    const height = editor.stowedHeight || (editor.iframe ? (parseFloat(editor.iframe.style.height) || 0) : 0);

    editor.loadingPlaceholder.style.setProperty("height", Math.ceil(height > 0 ? height : 64) + "px", "important");
    editor.loadingPlaceholder.style.removeProperty("display");
};

/**
 * Takes the placeholder away again.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.hideLoadingPlaceholder = function (editor)
{
    if (editor.loadingPlaceholder && editor.loadingPlaceholder.parentNode)
    {
        editor.loadingPlaceholder.parentNode.removeChild(editor.loadingPlaceholder);
    }

    editor.loadingPlaceholder = null;
};

/**
 * Takes the IFRAME off the screen while its form is being submitted.
 *
 * The browser is about to load the answer of the server into the IFRAME, and it does so gradually: for a moment the
 * comment holds a half-drawn page, which is what the visitor sees flash. In its place goes a spinning wheel, in the
 * very room the editor occupied. Should the server reject the comment, the edit form comes back, and with it the
 * IFRAME: syncEditorHeight() measures the new page and revealEditor() shows it again.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.stowFrame = function (editor)
{
    if (editor.iframe)
    {
        /*
         * Out of the flow it goes, and the placeholder takes its room: the page around the comment has no reason to
         * shift while the browser fetches the answer of the server. The comment which was here a moment ago is
         * deliberately not put back — it would look as though nothing had happened, and the visitor would wonder
         * whether their click registered.
         */
        editor.stowedHeight = parseFloat(editor.iframe.style.height) || 0;

        editor.iframe.style.setProperty("opacity", "0", "important");
        editor.iframe.style.setProperty("pointer-events", "none", "important");
        editor.iframe.style.setProperty("display", "none", "important");
    }

    akeeba.Engage.Comments.showLoadingPlaceholder(editor);

    if (editor.saveButton)
    {
        /*
         * The comment on the screen is the one from before the edit, so "please wait" would be a riddle; the button says
         * what the visitor is looking at. revealEditor() takes the note away when a page is seen again.
         */
        editor.saveButton.setAttribute(
            "data-akengage-pending",
            Joomla.Text._("COM_ENGAGE_COMMENTS_FORM_EDIT_BTN_SUBMIT")
        );

        akeeba.Engage.Comments.setEditorButtonLabel(
            editor.saveButton,
            Joomla.Text._("COM_ENGAGE_COMMENTS_FORM_BTN_SUBMIT_PLEASE_WAIT")
        );
    }

    editor.stowed = true;

    // Whatever page arrives next has to earn its height and its visibility all over again
    editor.revealed = false;
};

/**
 * Keeps the page the server sends the IFRAME to inside the IFRAME.
 *
 * Once the comment has been saved the controller sends the visitor back to the article — which is precisely what the
 * IFRAME would fetch: the whole article, menus, banner and footer, inside a comment. The submission carries the address
 * to return to, so it is given the same chrome-less template that was asked for when the editor was opened. The page
 * outside the IFRAME is untouched by this; reloadTopWindow() reloads that one.
 *
 * @param   HTMLFormElement  form  The edit form inside the IFRAME, just before it is submitted
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.keepFrameInFrame = function (form)
{
    const field = form.querySelector('[name="returnurl"]');

    if (!field || !field.value)
    {
        return;
    }

    try
    {
        const url = atob(field.value);

        /*
         * The anchor belongs to the page, not to the request: "…#akengage-comment-12&tmpl=component" asks for a comment
         * whose number is "12&tmpl=component", and the server, knowing nothing of such an anchor, answers with the
         * article and all of its chrome. The parameter goes on the query, the anchor stays at the end.
         */
        const hash = url.indexOf("#");
        const withoutAnchor = hash > -1 ? url.substring(0, hash) : url;
        const anchor = akeeba.Engage.Comments.withoutTemplateInAnchor(hash > -1 ? url.substring(hash) : "");

        if (/[?&]tmpl=/.test(withoutAnchor))
        {
            // Somebody already decided which template that page should use
            return;
        }

        field.value = btoa(
            withoutAnchor + (withoutAnchor.indexOf("?") > -1 ? "&" : "?") + "tmpl=component" + anchor
        );
    }
    catch (e)
    {
        // Unreadable; leave it exactly as it is
    }
};

/**
 * Are these two addresses the same page, the anchor aside?
 *
 * @param   string  first   An address
 * @param   string  second  Another address
 *
 * @return  boolean
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.isSamePage = function (first, second)
{
    const withoutAnchor = function (url)
    {
        return String(url || "").replace(/#.*$/, "");
    };

    return withoutAnchor(first) === withoutAnchor(second);
};

/**
 * Takes the chrome-less template off an address.
 *
 * The address the server sends the IFRAME to after a save is the article asked for without the chrome of the site, on
 * purpose: menus and banner and footer have no business inside a comment. The page the visitor is standing on wants
 * all of it, so the same address is of no use to the window above the IFRAME until that parameter is taken off it.
 * Joomla puts it there too on its own accord — its redirect keeps the template of the request — so it has to go
 * whatever put it there.
 *
 * @param   string  url  An address, with or without tmpl=component
 *
 * @return  string  The same address without that parameter, the anchor left alone
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.withoutFrameTemplate = function (url)
{
    const address = String(url || "");
    const hash = address.indexOf("#");
    const withoutAnchor = hash > -1 ? address.substring(0, hash) : address;
    const anchor = akeeba.Engage.Comments.withoutTemplateInAnchor(hash > -1 ? address.substring(hash) : "");
    const question = withoutAnchor.indexOf("?");

    if (question < 0)
    {
        return withoutAnchor + anchor;
    }

    const path = withoutAnchor.substring(0, question);
    const query = withoutAnchor.substring(question + 1)
        .split("&")
        .filter(function (pair)
        {
            return pair !== "" && pair !== "tmpl=component";
        });

    return path + (query.length ? "?" + query.join("&") : "") + anchor;
};

/**
 * Takes the chrome-less template off an anchor.
 *
 * Guards against the parameter having been appended after the anchor: "…#akengage-comment-12&tmpl=component" asks for
 * a comment which does not exist, and the answer is the whole article with its chrome around a comment.
 *
 * @param   string  anchor  An anchor, with or without "#", which may have been given the parameter to carry
 *
 * @return  string  The anchor without it
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.withoutTemplateInAnchor = function (anchor)
{
    return String(anchor || "").replace(/([?&])tmpl=component/g, "$1").replace(/[?&]+$/, "");
};

/**
 * The window the visitor is really looking at: this one, or the one which contains it.
 *
 * @return  object
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.topWindow = function ()
{
    try
    {
        return window.top;
    }
    catch (e)
    {
        // Not allowed to look above this window
        return window;
    }
};

/**
 * Reloads the page the visitor is looking at, with the anchor of the comment they have just edited.
 *
 * The server sends the IFRAME to the article, which is where the visitor already stands; the two addresses usually
 * differ in nothing but the anchor. Assigning such an address to the top window loads nothing at all, it merely moves
 * the screen to that anchor — which is how a saved comment used to leave the list of comments as it was while the
 * IFRAME filled itself with the whole article. The reload has to be asked for on its own.
 *
 * @param   string  url  The address the IFRAME was sent to after the comment was saved
 *
 * @return  void
 * @since   3.6.0-fork
 */
akeeba.Engage.Comments.reloadTopWindow = function (url)
{
    const top = akeeba.Engage.Comments.topWindow();

    // That address was meant for the IFRAME; the page above it is the site with all of its chrome
    const target = akeeba.Engage.Comments.withoutFrameTemplate(url);
    const anchor = target.replace(/^[^#]*/, "").replace(/^#/, "");

    if (target && akeeba.Engage.Comments.isSamePage(top.location.href, target))
    {
        try
        {
            if (anchor && top.location.hash !== "#" + anchor)
            {
                // Come back to the comment which was just edited, not to wherever the visitor happened to be looking
                top.location.hash = "#" + anchor;
            }

            top.location.reload();

            return;
        }
        catch (e)
        {
            // The careful way is refused by the browser; the blunt way follows
        }
    }

    try
    {
        top.location.href = target || window.location.href;
    }
    catch (e)
    {
        window.location.reload();
    }
};

/**
 * Copies the message the server displayed inside the IFRAME to the parent page, to be shown after the page reloads.
 *
 * @param   Document  frameDocument  The document inside the IFRAME
 *
 * @return  void
 */
akeeba.Engage.Comments.carryOverMessage = function (frameDocument)
{
    let html = "";

    ["#system-message-top", "#system-message-bottom", ".system-message"].forEach(function (selector)
    {
        if (html.length)
        {
            return;
        }

        const el = frameDocument.querySelector(selector);

        if (el && el.innerHTML.trim().length)
        {
            html = el.innerHTML;
        }
    });

    if (!html.length)
    {
        return;
    }

    try
    {
        window.sessionStorage.setItem("akeeba.Engage.Comments.message", html);
    }
    catch (e)
    {
        // Private browsing mode, perhaps. The visitor will not be told what happened, that's all.
    }
};

/**
 * Remembers the comment in the IFRAME, in case the server rejects the submission and sends the visitor back to the
 * article without it. CommentModel keeps its own copy in the user session; this is only the belt to their braces,
 * and it only matters for the few seconds between the submission and the page being reloaded.
 *
 * @param   object   editor  The editor object returned by openEditor()
 * @param   Element  form    The edit form inside the IFRAME
 *
 * @return  void
 */
akeeba.Engage.Comments.rememberComment = function (editor, form)
{
    const getValue = function (name)
    {
        const el = form.querySelector('[name="' + name + '"]');

        return (el === null) ? null : el.value;
    };

    const draft = {
        when:        new Date().getTime(),
        page:        window.location.pathname,
        id:          editor.id,
        body:        getValue("jform[body]"),
        name:        getValue("jform[name]"),
        email:       getValue("jform[email]"),
        parentId:    getValue("jform[parent_id]"),
        replyUserId: getValue("jform[reply_user_id]"),
    };

    if (draft.body === null)
    {
        return;
    }

    try
    {
        window.sessionStorage.setItem("akeeba.Engage.Comments.draft", JSON.stringify(draft));
    }
    catch (e)
    {
        // Nothing else to do
    }
};

/**
 * The comment has been saved; the copy which had been made of it is worthless now.
 *
 * @return  void
 */
akeeba.Engage.Comments.forgetComment = function ()
{
    try
    {
        window.sessionStorage.removeItem("akeeba.Engage.Comments.draft");
    }
    catch (e)
    {
        // Nothing else to do
    }
};

/**
 * Puts back the comment whose submission was rejected into the reply form, so that the visitor does not have to type
 * it all over again. The comment itself is gone from the page — it was never saved — therefore the reply form is the
 * only place its text can go.
 *
 * @return  void
 */
akeeba.Engage.Comments.restoreComment = function ()
{
    if (window.top !== window.self)
    {
        // This is the IFRAME of another page; the page which embedded it takes care of this
        return;
    }

    let stored;

    try
    {
        stored = window.sessionStorage.getItem("akeeba.Engage.Comments.draft");
    }
    catch (e)
    {
        return;
    }

    if (!stored)
    {
        return;
    }

    let draft = null;

    try
    {
        draft = JSON.parse(stored);
    }
    catch (e)
    {
        draft = null;
    }

    // Only a comment which was rejected a few minutes ago is worth restoring
    if (!draft || !draft.id || !draft.body || (new Date().getTime() - (draft.when || 0) > 900000))
    {
        akeeba.Engage.Comments.forgetComment();

        return;
    }

    // Not the article the comment belongs to: that comment is somebody else's business
    if (draft.page && (draft.page !== window.location.pathname))
    {
        return;
    }

    const form = document.forms["akengageCommentForm"];

    if (!(form instanceof HTMLFormElement))
    {
        return;
    }

    const bodyField = form.querySelector('[name="jform[body]"]');

    if (!bodyField || (bodyField.value !== ""))
    {
        return;
    }

    // The comment is being restored now; the copy is of no use to anybody else
    try
    {
        window.sessionStorage.removeItem("akeeba.Engage.Comments.draft");
    }
    catch (e)
    {
        // Nothing else to do
    }

    bodyField.value = draft.body;

    const fields = {
        parent_id:     draft.parentId,
        reply_user_id: draft.replyUserId,
        name:          draft.name,
        email:         draft.email,
    };

    Object.keys(fields).forEach(function (which)
    {
        const el = form.querySelector('[name="jform[' + which + ']"]');

        if (!el || !fields[which])
        {
            return;
        }

        // Do not overwrite what the visitor has typed in the meantime; only the hidden fields are set unasked
        if ((el.type !== "hidden") && (el.value !== ""))
        {
            return;
        }

        el.value = fields[which];
    });

    // The WYSIWYG editor knows nothing about text put in the textarea it replaces
    try
    {
        if (window.tinymce && bodyField.id)
        {
            const wysiwyg = window.tinymce.get(bodyField.id);

            if (wysiwyg)
            {
                wysiwyg.setContent(draft.body);
            }
        }
    }
    catch (e)
    {
        // The textarea will do just fine
    }

    akeeba.Engage.Comments.unhideReplyArea();

    document.location.hash = "";
    document.location.hash = "#akengageCommentForm";
};

/**
 * Shows the message the server had displayed inside the IFRAME before the page was reloaded.
 *
 * @return  void
 */
akeeba.Engage.Comments.restoreMessage = function ()
{
    if (window.top !== window.self)
    {
        // This is the IFRAME of another page; the page which embedded it takes care of this
        return;
    }

    let html;

    try
    {
        html = window.sessionStorage.getItem("akeeba.Engage.Comments.message");

        window.sessionStorage.removeItem("akeeba.Engage.Comments.message");
    }
    catch (e)
    {
        return;
    }

    if (!html)
    {
        return;
    }

    const section = document.querySelector("section.akengage-outer-container")
        || document.getElementById("akengage-comments-section");

    if (!(section instanceof HTMLElement))
    {
        // Not looking at the comments, e.g. this is the same script running inside the IFRAME
        return;
    }

    const message = document.createElement("div");

    message.setAttribute("class", "system-message akengage-comment-message");
    message.innerHTML = html;

    section.insertBefore(message, section.firstChild);
};

/**
 * Adds a "close" button to a page which was loaded in the IFRAME but is not the edit form, i.e. the visitor is not
 * allowed to edit the comment or their session has expired.
 *
 * @param   object    editor        The editor object returned by openEditor()
 * @param   Document  frameDocument The document inside the IFRAME
 *
 * @return  void
 */
akeeba.Engage.Comments.showEditorCloseButton = function (editor, frameDocument)
{
    if (frameDocument.getElementById("akengage-comment-edit-close"))
    {
        return;
    }

    const button = frameDocument.createElement("button");

    button.setAttribute("type", "button");
    button.setAttribute("id", "akengage-comment-edit-close");
    button.setAttribute("class", "btn btn-outline-danger btn-sm");
    button.style.cssText = "display:block;margin:.5em";
    button.textContent = Joomla.Text._("COM_ENGAGE_COMMENTS_EDIT_CLOSE");

    button.addEventListener("click", function (e)
    {
        e.preventDefault();

        akeeba.Engage.Comments.closeEditor(false);
    });

    (frameDocument.body || frameDocument.documentElement).appendChild(button);

    akeeba.Engage.Comments.syncEditorHeight(editor);

    // The visitor is here to read why they cannot edit this comment, so it has to be seen whatever its height is
    akeeba.Engage.Comments.revealEditor(editor.iframe, editor);
};

/**
 * Wires up the edit form which the IFRAME has just loaded.
 *
 * @param   object    editor        The editor object returned by openEditor()
 * @param   Window    frameWindow   The window inside the IFRAME
 * @param   Document  frameDocument The document inside the IFRAME
 * @param   Element   form          The edit form
 *
 * @return  void
 */
akeeba.Engage.Comments.wireEditForm = function (editor, frameWindow, frameDocument, form)
{
    editor.form = form;
    editor.hasForm = true;
    editor.formLoadedAt = Date.now();
    editor.isDirty = false;

    /**
     * The IFRAME has the edit form again, which means the server sent the visitor back to it: the submission was
     * rejected. Let them try again.
     */
    editor.submitting = false;
    akeeba.Engage.Comments.enableSaveButton(editor, true);

    // The Save and Cancel buttons normally live next to the comment; without them the visitor could not save at all
    if (!editor.saveButton)
    {
        akeeba.Engage.Comments.showFrameButtons(editor);
    }

    const bodyField = form.querySelector('[name="jform[body]"]');
    editor.initialBody = bodyField ? bodyField.value : null;

    const markDirty = function ()
    {
        editor.isDirty = true;
    };

    ["input", "change", "keyup", "paste"].forEach(function (eventName)
    {
        form.addEventListener(eventName, markDirty);
    });

    form.addEventListener("submit", function ()
    {
        // The submission is on its way; warning about unsaved changes would be wrong now
        editor.isDirty = false;

        // Where the server sends the IFRAME once the comment is saved must stay chrome-less, like the IFRAME itself
        akeeba.Engage.Comments.keepFrameInFrame(form);

        // A rejected submission sends the visitor back to the article, taking the comment they had just typed with
        // it; keep a copy so that it can be put back in the reply form.
        akeeba.Engage.Comments.rememberComment(editor, form);

        // Out of the screen it goes: the answer of the server is about to be loaded into it, and a half-drawn page
        // flashing in the middle of the comment is not what the visitor should see
        akeeba.Engage.Comments.stowFrame(editor);
    });

    const frameCancelButton = frameDocument.getElementById("akengage-comment-edit-cancel");

    if (akeeba.Engage.Comments.isElement(frameCancelButton))
    {
        frameCancelButton.addEventListener("click", function (e)
        {
            e.preventDefault();
            e.stopPropagation();

            akeeba.Engage.Comments.closeEditor(false);
        });
    }

    /**
     * The WYSIWYG editor boots long after the page has loaded: keep trying until it is there, then have it warn
     * whenever the visitor changes the comment. SetContent and ExecCommand are deliberately not listened to — the
     * editor fires them while it boots, which would make the comment look changed when it is not.
     */
    const watchWysiwygEditor = function (attempts)
    {
        if (editor.form !== form)
        {
            // The visitor moved on while the editor was booting
            return;
        }

        let found = false;

        try
        {
            const editors = (frameWindow.tinymce && frameWindow.tinymce.editors) || [];

            for (let i = 0; i < editors.length; i++)
            {
                if (editors[i].__akengageWired)
                {
                    found = true;

                    continue;
                }

                editors[i].__akengageWired = true;
                editors[i].on("change keyup undo redo", markDirty);

                found = true;
            }
        }
        catch (e)
        {
            // Nothing else to do
        }

        if (!found && (attempts > 0))
        {
            frameWindow.setTimeout(function ()
            {
                watchWysiwygEditor(attempts - 1);
            }, 250);
        }
    };

    watchWysiwygEditor(40);
};

/**
 * Starts watching the IFRAME: its height, and the pages it loads.
 *
 * @param   Element  iframe  The IFRAME
 * @param   object   editor  The editor object returned by openEditor()
 *
 * @return  void
 */
akeeba.Engage.Comments.observeEditor = function (iframe, editor)
{
    editor.resizeHandler = function ()
    {
        akeeba.Engage.Comments.syncEditorHeight(editor);
    };

    window.addEventListener("resize", editor.resizeHandler);

    if (typeof ResizeObserver !== "undefined")
    {
        editor.observers.push(new ResizeObserver(editor.resizeHandler));
    }

    iframe.addEventListener("load", function ()
    {
        let frameWindow;
        let frameDocument;

        try
        {
            frameWindow = iframe.contentWindow;
            frameDocument = iframe.contentDocument;
        }
        catch (e)
        {
            return;
        }

        if (!frameWindow || !frameDocument)
        {
            return;
        }

        // A page has arrived: it is no longer the one which was hidden while the comment was being submitted
        editor.stowed = false;

        /*
         * Back in the flow before it is measured — a hidden box has no height to be measured from. The IFRAME is still
         * transparent at this point; revealEditor() decides when it is worth seeing, and takes the placeholder out of
         * the way in the same breath, so that the two of them are never on the screen together. On the way to a reload
         * (below) the placeholder is deliberately left where it is: the spinning wheel is what the visitor has to look
         * at until the article comes back.
         */
        if (editor.iframe)
        {
            akeeba.Engage.Comments.showFrame(editor);
        }

        // Watch the contents of the IFRAME, so that its height can be kept in sync with them
        if (editor.observers.length && frameDocument.body && (editor.observedBody !== frameDocument.body))
        {
            editor.observedBody = frameDocument.body;

            try
            {
                editor.observers[0].observe(frameDocument.body);
            }
            catch (e)
            {
                // Nothing else to do
            }
        }

        const form = frameDocument.getElementById("akengage-comment-edit-form");

        if (akeeba.Engage.Comments.isForm(form))
        {
            akeeba.Engage.Comments.wireEditForm(editor, frameWindow, frameDocument, form);
            akeeba.Engage.Comments.syncEditorHeight(editor);

            return;
        }

        if (!editor.hasForm)
        {
            // The visitor is not allowed to edit this comment, or their session has expired
            akeeba.Engage.Comments.showEditorCloseButton(editor, frameDocument);

            return;
        }

        /**
         * The edit form was there and now it is gone: the comment has been saved (or the visitor was sent somewhere
         * else). Show them the message the server displayed inside the IFRAME, then reload the page just like the
         * standalone edit page used to. The URL of the frame is the URL of the article with the anchor of the comment
         * we have just saved.
         */
        const savedUrl = frameWindow.location.href;

        akeeba.Engage.Comments.forgetComment();
        akeeba.Engage.Comments.carryOverMessage(frameDocument);

        /*
         * Out of the way it goes: that page is the article which is about to be loaded, in a rectangle. The comment of
         * before is NOT put back — for the half second the page needs to come back that reads as the edit having been
         * lost. The room the editor had is kept instead; see closeEditor().
         */
        akeeba.Engage.Comments.closeEditor(true, false);

        akeeba.Engage.Comments.reloadTopWindow(savedUrl);
    });

    // Fonts, images and the WYSIWYG editor settle down a little while after the page has loaded
    editor.interval = window.setInterval(function ()
    {
        akeeba.Engage.Comments.syncEditorHeight(editor);
        akeeba.Engage.Comments.checkEditorHealth(editor);
        akeeba.Engage.Comments.rescueStuckEditor(editor);
    }, 500);
};

/**
 * Takes the WYSIWYG editor out of the way when it never came up.
 *
 * The editor is born with its container hidden and shows itself when it has finished loading. When it never finishes
 * loading — a style sheet it waits for never arrives, its own scripts give up half way through — the visitor is left
 * with a page where the textarea is hidden and the editor cannot be seen: nobody can read it, nobody can type in it.
 * The remains of the editor are removed and the textarea put back on the screen, so that the comment can at least be
 * corrected as plain text.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 */
akeeba.Engage.Comments.rescueStuckEditor = function (editor)
{
    // One look is enough once the editors are known to be alive, and none while a submission is on its way
    if (editor.rescued || editor.stowed)
    {
        return;
    }

    // The editor only exists once the form is on the screen
    const since = (editor.formLoadedAt || editor.startedAt);

    if ((Date.now() - since) < akeeba.Engage.Comments.editorPatience)
    {
        return;
    }

    let frameDocument;
    let frameWindow;

    try
    {
        frameDocument = editor.iframe.contentDocument;
        frameWindow = editor.iframe.contentWindow;
    }
    catch (e)
    {
        return;
    }

    if (!frameDocument || !frameDocument.body)
    {
        return;
    }

    const stuck = [];

    [].slice.call(frameDocument.body.querySelectorAll(".js-editor-tinymce")).forEach(function (wrapper)
    {
        const textarea = wrapper.querySelector("textarea");
        const container = wrapper.querySelector(".tox-tinymce");

        if (!textarea || !container)
        {
            // Nothing here to rescue
            return;
        }

        // A living editor is left in peace
        try
        {
            const instance = frameWindow.tinymce ? frameWindow.tinymce.get(textarea.id) : null;

            if (instance && instance.initialized)
            {
                editor.rescued = true;

                return;
            }
        }
        catch (e)
        {
            // The editor cannot be asked; judge by what can be seen
        }

        stuck.push({wrapper: wrapper, textarea: textarea, container: container});
    });

    if (!stuck.length)
    {
        editor.rescued = true;

        return;
    }

    /**
     * An editor on a slow connection may still be on its way, and it is better to wait a second than to throw away a
     * working editor: only an editor which is still not up after several looks is touched.
     */
    editor.stuckLooks = (editor.stuckLooks || 0) + 1;

    if (editor.stuckLooks < 4)
    {
        return;
    }

    editor.rescued = true;

    stuck.forEach(function (which)
    {
        which.container.parentNode.removeChild(which.container);

        which.textarea.style.setProperty("display", "block", "important");
        which.textarea.style.setProperty("visibility", "visible", "important");
        which.textarea.style.setProperty("opacity", "1", "important");
        which.textarea.style.setProperty("width", "100%", "important");
        which.textarea.style.setProperty("height", "20rem", "important");
        which.textarea.removeAttribute("aria-hidden");
    });

    console.warn(
        "Akeeba Engage: the WYSIWYG editor of the comment never came up; it was removed and the comment can be edited"
        + " as plain text. The page inside the IFRAME: "
        + akeeba.Engage.Comments.buildFrameUrl(editor.id).toString()
    );
};

/**
 * Tells whether the page in the IFRAME ever came up. An IFRAME which stays empty is far worse than a message saying
 * that the editor could not be loaded: the visitor sees a blank rectangle and has no idea what to do about it. The
 * most likely reasons are that the server refused to show the page inside a frame, or that it showed nothing at all.
 * In both cases a visible message with a link to the edit page takes the place of the IFRAME.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 */
akeeba.Engage.Comments.checkEditorHealth = function (editor)
{
    if (editor.failed || editor.stowed || !(editor.iframe instanceof HTMLElement))
    {
        return;
    }

    const waited = Date.now() - editor.startedAt;

    let frameDocument = null;

    try
    {
        frameDocument = editor.iframe.contentDocument;
    }
    catch (e)
    {
        // The frame was replaced by a page of another origin, or the browser refused to show it at all
        if (waited > 4000)
        {
            akeeba.Engage.Comments.showEditorError(editor, "unreadable");
        }

        return;
    }

    /**
     * The edit form is there but the page has collapsed to nothing: the WYSIWYG editor never came up, or the style
     * sheets of the site template hide everything there is to see. The visitor would be left with an empty rectangle.
     */
    if (editor.hasForm)
    {
        const sinceForm = (editor.formLoadedAt || editor.startedAt);

        if ((Date.now() - sinceForm) > 5000)
        {
            try
            {
                if (frameDocument.body && (frameDocument.body.scrollHeight < 40))
                {
                    akeeba.Engage.Comments.showEditorError(editor, "collapsed");
                }
            }
            catch (e)
            {
                // Nothing to say about it
            }
        }

        return;
    }

    if (waited < 8000)
    {
        return;
    }

    if (!akeeba.Engage.Comments.isDocument(frameDocument) || !frameDocument.body)
    {
        akeeba.Engage.Comments.showEditorError(editor, "unreadable");

        return;
    }

    /**
     * Nothing at all was rendered: the server sent an empty page, or one too broken to show anything. The close button
     * added by showEditorCloseButton() does not count as contents. A page with contents which is not the edit form is
     * left alone: the visitor may be reading why they are not allowed to edit this comment, and that button already
     * gave them a way out.
     */
    const contents = [].slice.call(frameDocument.body.children).filter(function (element)
    {
        return element.id !== "akengage-comment-edit-close";
    });

    const text = contents.map(function (element)
    {
        return element.textContent || "";
    }).join("").trim();

    if (!contents.length && (text === ""))
    {
        akeeba.Engage.Comments.showEditorError(editor, "blank");
    }
};

/**
 * Replaces the IFRAME with a message telling the visitor that the editor could not be loaded, with a link to the edit
 * page so that they can still edit their comment.
 *
 * @param   object   editor  The editor object returned by openEditor()
 * @param   string   reason  Why the editor was given up on, for the browser console
 *
 * @return  void
 */
akeeba.Engage.Comments.showEditorError = function (editor, reason)
{
    if (editor.failed)
    {
        return;
    }

    editor.failed = true;

    // The editor is not coming: a spinning wheel would be a promise that cannot be kept
    akeeba.Engage.Comments.hideLoadingPlaceholder(editor);

    const url = akeeba.Engage.Comments.buildFrameUrl(editor.id).toString();

    const box = document.createElement("div");

    box.className = "akengage-comment-edit-error";
    box.setAttribute("role", "alert");
    box.style.cssText = "display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;padding:.5rem;"
        + "border:1px solid rgba(0,0,0,.25);border-radius:.25em;";

    const message = document.createElement("p");

    message.style.margin = "0";
    message.textContent = Joomla.Text._("COM_ENGAGE_COMMENTS_EDIT_ERROR");
    box.appendChild(message);

    const link = document.createElement("a");

    link.className = "btn btn-primary";
    link.href = akeeba.Engage.Comments.buildEditUrl(editor.id);
    link.textContent = Joomla.Text._("COM_ENGAGE_COMMENTS_EDIT_OPEN_PAGE");
    box.appendChild(link);

    const closeButton = document.createElement("button");

    closeButton.setAttribute("type", "button");
    closeButton.className = "btn btn-outline-secondary";
    closeButton.textContent = Joomla.Text._("COM_ENGAGE_COMMENTS_EDIT_CLOSE");
    closeButton.addEventListener("click", function (e)
    {
        e.preventDefault();

        akeeba.Engage.Comments.closeEditor(false);
    });
    box.appendChild(closeButton);

    // The comment goes back on the screen; the visitor can still read it, they just cannot edit it here
    if (editor.body)
    {
        editor.body.classList.remove("d-none");
        editor.body.style.display = "";
    }

    if (editor.iframe.parentNode)
    {
        editor.iframe.parentNode.replaceChild(box, editor.iframe);
    }
    else
    {
        editor.container.insertBefore(box, editor.body);
    }

    editor.errorBox = box;

    console.warn(
        'Akeeba Engage: the in-place comment editor could not be loaded (' + reason + ').',
        '\nPage inside the IFRAME: ' + url,
        '\nStandalone edit page: ' + link.href
    );
};

/**
 * Puts the text of a button of the in-place editor, with its icon when it has one. The labels come from the language
 * files, so they are put in the button as text, never as HTML.
 *
 * @param   HTMLButtonElement  button  The button to write
 * @param   string             label   The text of the button
 *
 * @return  void
 */
akeeba.Engage.Comments.setEditorButtonLabel = function (button, label)
{
    /*
     * While a comment is on its way to the server the IFRAME is invisible but the comment under it is still the one
     * from before the edit: the button has to say what is really happening, not what the screen behind it shows. See
     * stowFrame().
     */
    label = button.getAttribute("data-akengage-pending") || label;

    button.textContent = "";

    const icon = button.getAttribute("data-akengage-icon");

    if (icon)
    {
        const iconElement = document.createElement("span");

        iconElement.setAttribute("class", icon);
        iconElement.setAttribute("aria-hidden", "true");
        button.appendChild(iconElement);
        button.appendChild(document.createTextNode(" "));
    }

    button.appendChild(document.createTextNode(label));
};

/**
 * Puts the Save and Cancel buttons of the editor where the "Edit" button of the comment is, hiding that button while
 * the visitor is editing. They belong to the comment, not to the rectangle holding the editor, and each stands on its
 * own so that a template can style them separately: .akengage-comment-edit-save-btn and .akengage-comment-edit-cancel-btn.
 *
 * @param   object   editor      The editor object returned by openEditor()
 * @param   Element  editButton  The "Edit" button of the comment which was clicked
 *
 * @return  boolean  Were they put there?
 */
akeeba.Engage.Comments.createEditorToolbar = function (editor, editButton)
{
    const wrapper = (editButton instanceof HTMLElement) ? editButton.parentNode : null;

    if (!(wrapper instanceof HTMLElement) || !(wrapper.parentNode instanceof HTMLElement))
    {
        return false;
    }

    // The buttons must look like the other buttons of the comment, so their classes are borrowed
    const buttonClass = (editButton.getAttribute("class") || "")
        .replace(akeeba.Engage.Comments.editButtonClass, "").replace(/\s+/g, " ").trim();

    /**
     * The buttons are built out of elements, never out of a string, since the labels come from the language files.
     * The icon is decoration, so it is hidden from assistive technology the way the templates hide the icons of their
     * own comment buttons.
     *
     * Each button goes in a DIV of its own, the way the moderation buttons of the comment do (.akengage-comment-
     * mark-possiblespam around .akengage-comment-possiblespam-btn), so that a template can lay out the pair without
     * having to know that they are buttons at all.
     *
     * @param   string    name     The name of the button: akengage-comment-[name] around akengage-comment-[name]-btn
     * @param   string    label    The text of the button
     * @param   function  handler  What happens when the visitor presses it
     * @param   string    icon     Classes of an <span> to put before the text, e.g. "fa fa-times"; empty for none
     *
     * @return  object  slot: the DIV holding the button; button: the button itself
     */
    const makeButton = function (name, label, handler, icon)
    {
        const button = document.createElement("button");

        button.setAttribute("type", "button");
        button.setAttribute("class", (buttonClass + " akengage-comment-" + name + "-btn").trim());

        if (icon)
        {
            button.setAttribute("data-akengage-icon", icon);
        }

        akeeba.Engage.Comments.setEditorButtonLabel(button, label);
        button.addEventListener("click", handler);

        const slot = document.createElement("div");

        slot.setAttribute("class", "akengage-comment-" + name);
        slot.appendChild(button);

        return {slot: slot, button: button};
    };

    const save = makeButton(
        "edit-save",
        Joomla.Text._("COM_ENGAGE_COMMENTS_FORM_EDIT_BTN_SUBMIT"),
        function (e)
        {
            e.preventDefault();

            akeeba.Engage.Comments.submitEditor(editor);
        },
        akeeba.Engage.Comments.saveButtonIcon
    );

    const cancel = makeButton(
        "edit-cancel",
        Joomla.Text._("COM_ENGAGE_COMMENTS_FORM_EDIT_BTN_CANCEL"),
        function (e)
        {
            e.preventDefault();

            if (editor.submitting)
            {
                // The comment is on its way to the server, the page will be reloaded shortly anyway
                return;
            }

            akeeba.Engage.Comments.closeEditor(false);
        },
        akeeba.Engage.Comments.cancelButtonIcon
    );

    // Each in a DIV of its own, one after the other, where the "Edit" button was
    wrapper.parentNode.insertBefore(save.slot, wrapper.nextSibling);
    wrapper.parentNode.insertBefore(cancel.slot, save.slot.nextSibling);

    wrapper.classList.add("d-none");
    wrapper.style.display = "none";

    editor.saveButton = save.button;
    editor.cancelButton = cancel.button;
    editor.saveSlot = save.slot;
    editor.cancelSlot = cancel.slot;
    editor.hiddenWrapper = wrapper;

    return true;
};

/**
 * Puts the "Edit" button back and removes the Save and Cancel buttons added for the editor.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 */
akeeba.Engage.Comments.removeEditorToolbar = function (editor)
{
    // The buttons go away with the DIVs they were put in, leaving nothing behind where the "Edit" button was
    [["saveSlot", "saveButton"], ["cancelSlot", "cancelButton"]].forEach(function (pair)
    {
        const slot = editor[pair[0]];
        const button = editor[pair[1]];

        if (slot && slot.parentNode)
        {
            slot.parentNode.removeChild(slot);
        }
        else if (button && button.parentNode)
        {
            // The button was moved out of its DIV; it is still on the screen, so it still has to go
            button.parentNode.removeChild(button);
        }

        editor[pair[0]] = null;
        editor[pair[1]] = null;
    });

    if (editor.hiddenWrapper)
    {
        editor.hiddenWrapper.classList.remove("d-none");
        editor.hiddenWrapper.style.display = "";
        editor.hiddenWrapper = null;
    }
};

/**
 * Lets the buttons of the form inside the IFRAME be seen. Only useful when the Save and Cancel buttons could not be
 * placed next to the comment: without any buttons the visitor could not save the comment at all.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 */
akeeba.Engage.Comments.showFrameButtons = function (editor)
{
    if (!editor.form)
    {
        return;
    }

    const controls = editor.form.querySelector(":scope > .akengage-comment-edit-controls");

    if (controls)
    {
        controls.style.setProperty("display", "block", "important");
    }
};

/**
 * Makes the IFRAME visible and as wide as the comment, whatever the site template's style sheets say about IFRAMES.
 * Everything is important because site templates love to give IFRAMES a height of a pixel or an aspect ratio.
 *
 * @param   Element  iframe  The IFRAME
 *
 * @return  void
 */
akeeba.Engage.Comments.styleEditorFrame = function (iframe)
{
    const rules = {
        "display":         "block",
        "visibility":      "visible",
        "opacity":         "0",
        "box-sizing":      "border-box",
        "width":           "100%",
        "min-width":       "100%",
        "max-width":       "100%",
        "flex":            "1 1 100%",

        /*
         * Nothing on any side to begin with: the room above the editor is given by revealEditor() at the moment the
         * editor is seen. A margin here would sit under the comment while its editor is still on its way, shoving the
         * text of the comment down by a press of the button, before there is anything to see. Spelled out one side at
         * a time rather than as the "margin" shorthand followed by a longhand, so that nothing depends on the order of
         * this list; and !important, because a site template may have its own ideas about how much room an IFRAME wants.
         */
        "margin-top":      "0",
        "margin-right":    "0",
        "margin-bottom":   "0",
        "margin-left":     "0",

        "padding":         "0",

        /*
         * No border: the editor inside the IFRAME draws its own box, and a line around it is a second frame round the
         * same rectangle. Longhand rather than the "border" shorthand, and !important, because a site template may
         * have its own ideas about how an IFRAME should look.
         */
        "border-width":    "0",
        "border-style":    "none",
        "border-color":    "transparent",
        "border-radius":   "0",

        "background":      "transparent",
        "transition":      "opacity .12s ease-out",
    };

    Object.keys(rules).forEach(function (property)
    {
        iframe.style.setProperty(property, rules[property], "important");
    });

    /*
     * Invisible and without a height to begin with: the editor is only shown once the height of its contents is known,
     * see syncEditorHeight(). A rectangle of a guessed height is what makes the comment jump about while the edit page
     * is on its way.
     */
    iframe.style.setProperty("height", "0", "important");
    iframe.style.setProperty("min-height", "0", "important");
    iframe.style.setProperty("max-height", "none", "important");
};

/**
 * Submits the form inside the IFRAME the way the visitor submitting it themselves would: checking the form and having
 * the WYSIWYG editor put its text back in the textarea is the business of the page inside the IFRAME.
 *
 * @param   object  editor  The editor object returned by openEditor()
 *
 * @return  void
 */
akeeba.Engage.Comments.submitEditor = function (editor)
{
    if (!editor.form || editor.submitting)
    {
        return;
    }

    editor.submitting = true;
    editor.submitted = false;

    akeeba.Engage.Comments.enableSaveButton(editor, false);

    // The short delay lets the browser redraw the button before the IFRAME goes away
    editor.submitTimer = window.setTimeout(function ()
    {
        editor.submitTimer = null;

        // The visitor may have cancelled, or opened another comment, while the button was waiting
        if (akeeba.Engage.Comments.editing !== editor)
        {
            return;
        }

        const submitButton = editor.form.querySelector("button[type=submit], input[type=submit]");

        try
        {
            if (submitButton)
            {
                submitButton.click();
            }
            else if (typeof editor.form.requestSubmit === "function")
            {
                editor.form.requestSubmit();

                editor.submitted = true;
            }
            else
            {
                editor.form.submit();

                editor.submitted = true;
            }
        }
        catch (e)
        {
            editor.form.submit();

            editor.submitted = true;
        }

        /**
         * Joomla validates the form when its button is clicked, and an incomplete comment never reaches the server: no
         * submission, and no message to tell the visitor why. The button must not stay frozen on "please wait" for an
         * answer which will never come, nor Cancel stay locked because of it. A form which really did submit has put
         * the IFRAME away itself (stowFrame), and that one is left alone.
         */
        editor.revertTimer = window.setTimeout(function ()
        {
            editor.revertTimer = null;

            if (akeeba.Engage.Comments.editing !== editor || editor.stowed || editor.submitted)
            {
                return;
            }

            editor.submitting = false;

            akeeba.Engage.Comments.enableSaveButton(editor, true);
        }, 1500);
    }, 100);
};

/**
 * Tells the visitor that the comment is on its way to the server, or that they may try again after a rejected
 * submission.
 *
 * @param   object   editor  The editor object returned by openEditor()
 * @param   boolean  enabled  May the visitor press the button?
 *
 * @return  void
 */
akeeba.Engage.Comments.enableSaveButton = function (editor, enabled)
{
    const button = editor.saveButton;

    if (!(button instanceof HTMLElement))
    {
        return;
    }

    /*
     * The "disabled" CLASS, never the "disabled" PROPERTY.
     *
     * The property makes the button match .btn:disabled, and the site template shares that selector with
     * .btn:focus-visible and .btn:active:
     *
     *     .btn:active, .btn:disabled, .btn:focus-visible { background-color: var(--button-bg-focus-visible) }
     *
     * so a comment on its way to the server would repaint the Save button in the template's highlight blue, as if the
     * visitor were pressing it. The class alone falls under the rule above it, .btn.disabled, which keeps the colours
     * of the button and only fades it — and gives it pointer-events: none besides. Nothing can slip through:
     * submitEditor() refuses to submit twice, and the Cancel button ignores clicks while a submission is pending.
     */
    if (enabled)
    {
        button.classList.remove("disabled");
        button.removeAttribute("aria-disabled");
        button.removeAttribute("data-akengage-pending");
        akeeba.Engage.Comments.setEditorButtonLabel(
            button,
            Joomla.Text._("COM_ENGAGE_COMMENTS_FORM_EDIT_BTN_SUBMIT")
        );
    }
    else
    {
        button.classList.add("disabled");
        button.setAttribute("aria-disabled", "true");

        akeeba.Engage.Comments.setEditorButtonLabel(
            button,
            Joomla.Text._("COM_ENGAGE_COMMENTS_FORM_BTN_SUBMIT_PLEASE_WAIT")
        );
    }
};

/**
 * Opens the in-place editor for a comment.
 *
 * @param   Element    container  The article element of the comment
 * @param   int|string  id        The comment ID
 * @param   Element     editButton  The "Edit" button which was clicked, if any
 *
 * @return  boolean  Was it opened? False means the caller should fall back to loading the edit page.
 */
akeeba.Engage.Comments.openEditor = function (container, id, editButton)
{
    const body = container.querySelector(".akengage-comment-body");

    if (!(body instanceof HTMLElement))
    {
        return false;
    }

    // One editor at a time; the visitor may have to agree to abandon the one they are using
    if (!akeeba.Engage.Comments.closeEditor(true))
    {
        return true;
    }

    /**
     * The address of the page in the IFRAME comes first: if it cannot even be worked out, nothing has been taken away
     * from the visitor yet and the caller can send them to the standalone edit page instead.
     */
    let url;

    try
    {
        url = akeeba.Engage.Comments.buildFrameUrl(id).toString();
    }
    catch (e)
    {
        return false;
    }

    const iframe = document.createElement("iframe");

    iframe.className = akeeba.Engage.Comments.editFrameClass;
    iframe.setAttribute("title", Joomla.Text._("COM_ENGAGE_COMMENTS_EDIT_HEADER"));

    akeeba.Engage.Comments.styleEditorFrame(iframe);

    // The comment stays where it is until the editor has a height of its own; see revealEditor()
    body.parentNode.insertBefore(iframe, body);

    iframe.src = url;

    const editor = {
        id:              id,
        container:       container,
        iframe:          iframe,
        body:            body,
        form:            null,
        hasForm:         false,
        formLoadedAt:    null,
        rescued:         false,
        revealed:        false,
        stowed:          false,
        loadingPlaceholder: null,
        stowedHeight:    0,
        stuckLooks:      0,
        observedBody:    null,
        isDirty:         false,
        initialBody:     null,
        observers:       [],
        interval:        null,
        submitTimer:     null,
        revertTimer:     null,
        revealTimer:     null,
        candidateHeight: 0,
        submitted:       false,
        resizeHandler:   null,
        hiddenWrapper:   null,
        saveButton:      null,
        saveSlot:        null,
        cancelButton:    null,
        cancelSlot:      null,
        errorBox:        null,
        failed:          false,
        startedAt:       Date.now(),
        submitting:      false,
    };

    akeeba.Engage.Comments.editing = editor;

    /**
     * The editor is on the screen by now; the rest only makes it comfortable, and none of it must be able to keep the
     * visitor from editing their comment.
     */
    try
    {
        akeeba.Engage.Comments.observeEditor(iframe, editor);

        if (editButton)
        {
            akeeba.Engage.Comments.createEditorToolbar(editor, editButton);
        }

        iframe.scrollIntoView({block: "nearest", behavior: "smooth"});
    }
    catch (e)
    {
        console.warn("Akeeba Engage: the in-place comment editor came up, but something went wrong around it.", e);
    }

    return true;
};

akeeba.Engage.Comments.onEditButton = function (e)
{
    e.preventDefault();

    const id = akeeba.Engage.Comments.getAssetIdFromEvent(e);
    const container = document.getElementById("akengage-comment-" + id);

    // One editor at a time: the visitor must agree to abandon the comment they may already be editing
    if (!akeeba.Engage.Comments.closeEditor(false))
    {
        return;
    }

    if ((container instanceof HTMLElement) && container.querySelector(".akengage-comment-body"))
    {
        if (akeeba.Engage.Comments.openEditor(container, id, e.currentTarget))
        {
            return;
        }
    }

    // Something is not as expected, e.g. a template override without the markup needed: load the edit page
    window.location = akeeba.Engage.Comments.buildEditUrl(id);
};


akeeba.Engage.Comments.onDeleteButton = function (e)
{
    e.preventDefault();

    let shouldProceed = confirm(Joomla.Text._("COM_ENGAGE_COMMENTS_DELETE_PROMPT"));

    if (!shouldProceed)
    {
        return;
    }

    /**
     * Construct the edit URL for the comment. The akeeba.Engage.Comments.editURL script option key comes from the
     * components/com_engage\View\Comments\Html.php file.
     */
    var id = akeeba.Engage.Comments.getAssetIdFromEvent(e);

    window.location = atob(Joomla.getOptions("akeeba.Engage.Comments.deleteURL")).replace("__ID__", id);
};

akeeba.Engage.Comments.onPublishButton = function (e)
{
    e.preventDefault();

    /**
     * Construct the edit URL for the comment. The akeeba.Engage.Comments.publishURL script option key comes from the
     * components/com_engage\View\Comments\Html.php file.
     */
    const id = akeeba.Engage.Comments.getAssetIdFromEvent(e);
    const url = new URL(atob(Joomla.getOptions("akeeba.Engage.Comments.publishURL")).replace("__ID__", id), window.location.origin);
    url.searchParams.set("returnurl", btoa(atob(url.searchParams.get("returnurl")).replaceAll("__ID__", id)));
    window.location = url;
};

akeeba.Engage.Comments.onUnpublishButton = function (e)
{
    e.preventDefault();

    /**
     * Construct the edit URL for the comment. The akeeba.Engage.Comments.unpublishURL script option key comes from
     * the components/com_engage\View\Comments\Html.php file.
     */
    const id = akeeba.Engage.Comments.getAssetIdFromEvent(e);
    const url = new URL(atob(Joomla.getOptions("akeeba.Engage.Comments.unpublishURL")).replace("__ID__", id), window.location.origin);
    url.searchParams.set("returnurl", btoa(atob(url.searchParams.get("returnurl")).replaceAll("__ID__", id)));
    window.location = url;
};

akeeba.Engage.Comments.onMarkHamButton = function (e)
{
    e.preventDefault();

    const id = akeeba.Engage.Comments.getAssetIdFromEvent(e);
    const url = new URL(atob(Joomla.getOptions("akeeba.Engage.Comments.markhamURL")).replace("__ID__", id), window.location.origin);
    url.searchParams.set("returnurl", btoa(atob(url.searchParams.get("returnurl")).replaceAll("__ID__", id)));
    window.location = url;
};

akeeba.Engage.Comments.onMarkSpamButton = function (e)
{
    e.preventDefault();

    let shouldProceed = confirm(Joomla.Text._("COM_ENGAGE_COMMENTS_MARKSPAM_PROMPT"));

    if (!shouldProceed)
    {
        return;
    }

    const id = akeeba.Engage.Comments.getAssetIdFromEvent(e);
    const url = new URL(atob(Joomla.getOptions("akeeba.Engage.Comments.markspamURL")).replace("__ID__", id), window.location.origin);
    url.searchParams.set("returnurl", btoa(atob(url.searchParams.get("returnurl")).replaceAll("__ID__", id)));
    window.location = url;
};

akeeba.Engage.Comments.onMarkPossibleSpamButton = function (e)
{
    e.preventDefault();

    let shouldProceed = confirm(Joomla.Text._("COM_ENGAGE_COMMENTS_MARKPOSSIBLESPAM_PROMPT"));

    if (!shouldProceed)
    {
        return;
    }

    const id = akeeba.Engage.Comments.getAssetIdFromEvent(e);
    const url = new URL(atob(Joomla.getOptions("akeeba.Engage.Comments.possiblespamURL")).replace("__ID__", id), window.location.origin);
    url.searchParams.set("returnurl", btoa(atob(url.searchParams.get("returnurl")).replaceAll("__ID__", id)));
    window.location = url;
};

akeeba.Engage.Comments.onReplyButton = function (e)
{
    e.preventDefault();

    var clickedElement = e.currentTarget;

    if (clickedElement === null)
    {
        return false;
    }

    akeeba.Engage.Comments.unhideReplyArea();

    var parentId      = (clickedElement.dataset["akengageid"] ?? 0) * 1;
    var inReplyToName = clickedElement.dataset["akengagereplyto"] ?? 0;
    var parentUserId  = (clickedElement.dataset["akengagereplyuserid"] ?? 0) * 1;
    var form          = document.forms["akengageCommentForm"];
    var wrapper       = document.getElementById("akengage-comment-inreplyto-wrapper");

    form["jform[parent_id]"].value = parentId;
    form["jform[reply_user_id]"].value = parentUserId;
    wrapper.classList.add('d-none');
    wrapper.style.display = "none";

    if (parentId !== 0)
    {
        var inReplyTo       = document.getElementById("akengage-comment-inreplyto-name");
        inReplyTo.innerText = inReplyToName;

        wrapper.classList.remove('d-none');
        wrapper.style.display = "";
    }

    document.location.hash = "";
    document.location.hash = "#akengageCommentForm";
};

akeeba.Engage.Comments.onCancelReplyButton = function (e)
{
    e.preventDefault();

    var form      = document.forms["akengageCommentForm"];
    var wrapper   = document.getElementById("akengage-comment-inreplyto-wrapper");
    var inReplyTo = document.getElementById("akengage-comment-inreplyto-name");

    form["jform[parent_id]"].value = 0;
    form["jform[reply_user_id]"].value = 0;
    wrapper.style.display          = "none";
    wrapper.classList.add('d-none');
    inReplyTo.innerText            = "";
};

akeeba.Engage.Comments.saveCommenterInfo = function (e)
{
    if (typeof window.localStorage === "undefined")
    {
        return;
    }

    var storedName  = window.localStorage.getItem("engageGuestComment_name");
    var storedEmail = window.localStorage.getItem("engageGuestComment_email");

    window.localStorage.removeItem("engageGuestComment_name");
    window.localStorage.removeItem("engageGuestComment_email");

    var elSaveInfo = document.getElementById("akengage-comment-form-saveinfo");

    if (!(elSaveInfo instanceof Element) || !elSaveInfo.checked)
    {
        return;
    }

    var elName  = document.getElementById("akengage-comment-form-name");
    var elEmail = document.getElementById("akengage-comment-form-email");

    if (!(elName instanceof Element) || !(elEmail instanceof Element))
    {
        return;
    }

    var myName  = elName.value;
    var myEmail = elEmail.value;

    if ((storedName === null) || (storedEmail === null))
    {
        storedName  = myName;
        storedEmail = myEmail;
    }

    if ((myName !== storedName) || (myEmail !== storedEmail) || (myName === "") || (myEmail === ""))
    {
        window.localStorage.removeItem("engageGuestComment_name");
        window.localStorage.removeItem("engageGuestComment_email");

        return;
    }

    window.localStorage.setItem("engageGuestComment_name", myName);
    window.localStorage.setItem("engageGuestComment_email", myEmail);
};

akeeba.Engage.Comments.loadCommenterInfo = function ()
{
    if (typeof window.localStorage === "undefined")
    {
        return;
    }

    var storedName  = window.localStorage.getItem("engageGuestComment_name");
    var storedEmail = window.localStorage.getItem("engageGuestComment_email");

    if ((storedName === "") || (storedEmail === "") || (storedName === null) || (storedEmail === null))
    {
        storedName  = "";
        storedEmail = "";
    }

    var elName  = document.getElementById("akengage-comment-form-name");
    var elEmail = document.getElementById("akengage-comment-form-email");

    if (!(elName instanceof Element) || !(elEmail instanceof Element))
    {
        return;
    }

    if ((elName.value == "") && (elEmail.value == ""))
    {
        elName.value  = storedName;
        elEmail.value = storedEmail;
    }

    if ((storedName === "") || (storedEmail === ""))
    {
        return;
    }

    var elSaveInfo = document.getElementById("akengage-comment-form-saveinfo");

    if (elSaveInfo instanceof Element)
    {
        elSaveInfo.setAttribute("checked", "checked");
    }
};

akeeba.Engage.Comments.onHiderButton = function (e)
{
    akeeba.Engage.Comments.unhideReplyArea();
};

akeeba.Engage.Comments.unhideReplyArea = function ()
{
    var elFormArea = document.getElementById("akengageCommentForm");
    var elHider    = document.getElementById("akengage-comment-hider");

    elFormArea.classList.remove('d-none');
    elFormArea.style.display = "";

    if (elHider)
    {
        elHider.classList.add('d-none');
        elHider.style.display = "none";
    }
};

akeeba.Engage.Comments.onSubmit = function (e) {
    const elButton = e.currentTarget;

    if (!elButton)
    {
        return;
    }

    const elForm = document.forms['akengage-comment-form'];

    if (!elForm)
    {
        return;
    }

    e.preventDefault();

    elButton.classList.add('disabled');
    elButton.style.disabled = "disabled";
    elButton.innerHTML      = Joomla.Text._("COM_ENGAGE_COMMENTS_FORM_BTN_SUBMIT_PLEASE_WAIT");

    // The small delay is necessary for the browser to have the chance to redraw the button
    window.setTimeout(() => elForm.submit(), 150);
};

[].slice.call(document.querySelectorAll("button.akengage-comment-edit-btn")).forEach(function (el)
{
    el.addEventListener("click", akeeba.Engage.Comments.onEditButton);
});

[].slice.call(document.querySelectorAll("button.akengage-comment-delete-btn")).forEach(function (el)
{
    el.addEventListener("click", akeeba.Engage.Comments.onDeleteButton);
});

[].slice.call(document.querySelectorAll("button.akengage-comment-reply-btn")).forEach(function (el)
{
    el.addEventListener("click", akeeba.Engage.Comments.onReplyButton);
});

[].slice.call(document.querySelectorAll("button.akengage-comment-unpublish-btn")).forEach(function (el)
{
    el.addEventListener("click", akeeba.Engage.Comments.onUnpublishButton);
});

[].slice.call(document.querySelectorAll("button.akengage-comment-publish-btn")).forEach(function (el)
{
    el.addEventListener("click", akeeba.Engage.Comments.onPublishButton);
});

[].slice.call(document.querySelectorAll("button.akengage-comment-markham-btn")).forEach(function (el)
{
    el.addEventListener("click", akeeba.Engage.Comments.onMarkHamButton);
});

[].slice.call(document.querySelectorAll("button.akengage-comment-markspam-btn")).forEach(function (el)
{
    el.addEventListener("click", akeeba.Engage.Comments.onMarkSpamButton);
});

[].slice.call(document.querySelectorAll("button.akengage-comment-possiblespam-btn")).forEach(function (el)
{
    el.addEventListener("click", akeeba.Engage.Comments.onMarkPossibleSpamButton);
});

var inReplyTo = document.getElementById("akengage-comment-inreplyto-cancel");
if (inReplyTo)
{
    inReplyTo.addEventListener("click", akeeba.Engage.Comments.onCancelReplyButton);
}

var commentForm = document.getElementById("akengageCommentForm");
if (commentForm)
{
    commentForm.addEventListener("submit", akeeba.Engage.Comments.saveCommenterInfo);
}

var elHider = document.getElementById("akengage-comment-hider-button");
if (elHider)
{
    elHider.addEventListener("click", akeeba.Engage.Comments.onHiderButton);
}

if (Joomla.getOptions("akeeba.Engage.Comments.pleaseWait", 0) == 1)
{
    [].slice.call(document.querySelectorAll("button.akengage-comment-submit-btn")).forEach(function (el)
    {
        el.addEventListener("click", akeeba.Engage.Comments.onSubmit);
    });
}

akeeba.Engage.Comments.loadCommenterInfo();

// The visitor may be coming back to the article after a reload which followed an in-place edit
akeeba.Engage.Comments.restoreMessage();
akeeba.Engage.Comments.restoreComment();

