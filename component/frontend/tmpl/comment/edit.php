<?php
/**
 * @package   AkeebaEngage
 * @copyright Copyright (c)2020-2025 Nicholas K. Dionysopoulos / Akeeba Ltd
 * @license   GNU General Public License version 3, or later
 */

defined('_JEXEC') or die();

/**
 * View Template for the editing comments.
 *
 * This View Template allows a user to edit a comment. This happens in two cases:
 * - A user with the Edit Own privilege edits their own comment
 * - A user with the Edit privilege edits their own OR someone else's comment
 *
 * When editing someone else's comment you can also edit their name and email address, as long as the comment was filed
 * by a guest user.
 */

use Joomla\CMS\Factory;
use Joomla\CMS\HTML\HTMLHelper;
use Joomla\CMS\Language\Text;
use Joomla\CMS\Router\Route;

/** @var \Akeeba\Component\Engage\Site\View\Comment\HtmlView $this */

/*
 * Inside the IFRAME the comments use to edit a comment in place? Its scripts ask for the chrome-less version of this
 * page so that the site template is not rendered inside the comment, and that has to be carried over to the form
 * submission: without it a rejected submission would send the IFRAME back to the fully decorated page. See
 * HtmlView::$inFrame and media/js/comments.js.
 */
$isInFrame = (bool) ($this->inFrame ?? (Factory::getApplication()->input->getCmd('tmpl') === 'component'));

HTMLHelper::_('behavior.formvalidator');

if ($isInFrame)
{
	/*
	 * The site template decides which colours it is showing, and does so in a way this page cannot know: a template may
	 * put an attribute on its own <html> element, for instance data-theme. Two ways of finding out, both run before the
	 * deferred scripts of the template so that the WYSIWYG editor is given the skin which suits the colours the visitor
	 * is already looking at:
	 *
	 * - The parent document is on the same site, so its <html> element can be read directly. This is the usual case, and
	 *   the only one which works when the parent had nothing to pass along.
	 * - The parent said which colours it uses through the URL, or the form carries them over from the page it was drawn
	 *   from (see the hidden akengage_theme field below). This is what a rejected submission runs on, and what a page
	 *   which is not the direct parent, or may not be looked at, falls back on.
	 */
	$themeNames = json_encode(array_values($this->frameThemeAttributes ?? []), JSON_UNESCAPED_SLASHES);

	echo '<script>'
		. 'try{'
		. 'var akParent = window.parent.document.documentElement, akNames = ' . $themeNames . ';'
		. 'for (var akI = 0; akI < akNames.length; akI++)'
		. '{'
		. 'var akValue = akParent.getAttribute(akNames[akI]);'
		. 'if (akValue) { document.documentElement.setAttribute(akNames[akI], akValue); }'
		. '}'
		. '}'
		. 'catch (akError) {}'
		. '</script>' . PHP_EOL;

	// The colour scheme passed down by the page which embedded this one; see HtmlView::getFrameThemeScript()
	echo '<script>' . ($this->frameThemeScript ?? '') . '</script>' . PHP_EOL;

	/*
	 * A rectangle inside somebody else's page: no chrome, no margins around the editor, and the colours of the page
	 * which contains it left to shine through. The submit and cancel buttons are not shown here either, they are drawn
	 * next to the comment by media/js/comments.js.
	 */
	echo '<style>
			html, body {
				margin: 0 !important;
				padding: 0 !important;
				background: transparent !important;

				/*
				 * Inside an IFRAME "vh" is the height of the IFRAME itself. A template which says
				 * "body { min-height: 100vh }" — most of them do — would make this page as tall as it is made, so
				 * measuring it would grow it by the extra just given to it, again and again. Nothing decides the
				 * height but the form this page holds.
				 */
				height: auto !important;
				min-height: 0 !important;
				max-height: none !important;

				/*
				 * This page is as tall as its contents and is told about it as they change; a scroll bar would say
				 * otherwise, and it would steal a dozen pixels of their width. "clip" rather than "hidden", because
				 * hidden leaves a scrollable box which something may still scroll out of sight.
				 */
				overflow: clip !important;
			}

			#akengage-comment-edit-form {
				margin: 0 !important;
				padding: 0 !important;
			}

			/*
			 * A row of fields of its own, with a slim gap between rows: the space a style sheet gives a .control-group
			 * outside a comment — a page-wide margin, usually — is far too much for a rectangle this size. Placed
			 * before the two rules below so that a row which happens to be the first or the last of the form still
			 * does not push the editor away from the edges.
			 */
			#akengage-comment-edit-form > .control-group {
				margin: 0.25rem 0 !important;
			}

			#akengage-comment-edit-form > :first-child {
				margin-top: 0 !important;
			}

			#akengage-comment-edit-form > :last-child {
				margin-bottom: 0 !important;
			}

			#akengage-comment-edit-form > fieldset {
				margin: 0 !important;
				padding: 0 !important;
			}

			/*
			 * Only the buttons of this template go away, never a field of the form: the WYSIWYG editor is itself
			 * wrapped in a .control-group by Joomla, and hiding that is how an editor which works perfectly ends up
			 * invisible.
			 */
			#akengage-comment-edit-form > .akengage-comment-edit-controls {
				display: none !important;
			}

			/*
			 * The visitor is correcting one comment in a rectangle in the middle of another page, not writing an
			 * article: the editor of the standalone page, half a screen tall, is far too much for that. A template
			 * which wants it differently sets --akengage-editor-height on the field.
			 */
			#akengage-comment-edit-form .js-editor-tinymce {
				--akengage-editor-height: 18.75rem;
			}

			#akengage-comment-edit-form .tox-tinymce {
				height: var(--akengage-editor-height, 18.75rem) !important;
				min-height: 6rem;
			}

			/*
			 * TinyMCE docks its toolbar when it believes the editor has been scrolled out of view: it fades the editor
			 * container out (tox-editor-dock-fadeout: opacity 0 AND visibility hidden) and shows a docked copy of it at
			 * the top of the window. Inside a comment there is nothing to scroll out of view — the overflow is clipped
			 * and the page is exactly as tall as its contents — and a docked copy pinned to a window would in any case
			 * be clipped away by that same overflow. Firefox draws that as an editor with no editor at all.
			 *
			 * Docking is therefore denied to it: whatever TinyMCE decides about being off the screen, the editor stays
			 * on it. Only the elements carrying those classes are touched, so nothing TinyMCE hides for a good reason
			 * is forced open.
			 */
			#akengage-comment-edit-form .tox-editor-dock-transition,
			#akengage-comment-edit-form .tox-editor-dock-fadeout {
				opacity: 1 !important;
				visibility: visible !important;
				transition: none !important;

				/* …and it is not slid somewhere the clipped overflow would swallow it */
				transform: none !important;
			}
		</style>' . PHP_EOL;
}
?>

<form action="<?= Route::_('index.php?option=com_engage&task=comment.save') ?>"
		method="post" name="akengage-comment-edit-form" id="akengage-comment-edit-form"
		class="akengage-comment-edit-form form-validate"
		aria-label="<?= Text::_('COM_ENGAGE_COMMENTS_EDIT_HEADER', true) ?>"
>
	<input type="hidden" name="returnurl" value="<?= base64_encode($this->returnUrl) ?>">
	<input type="hidden" name="view" value="">
	<input type="hidden" name="id" value="<?= $this->item->id ?>">
	<?php if ($isInFrame): ?>
	<input type="hidden" name="tmpl" value="component">
	<?php if ($this->frameThemeParam): ?>
	<input type="hidden" name="akengage_theme" value="<?= $this->frameThemeParam ?>">
	<?php endif; ?>
	<?php endif; ?>
	<?= HTMLHelper::_('form.token') ?>

	<?php if (!$isInFrame): ?>
	<h3 class="h4 my-3">
		<?= Text::_('COM_ENGAGE_COMMENTS_EDIT_HEADER') ?>
	</h3>
	<?php endif; ?>

	<?php foreach (array_keys($this->form->getFieldsets()) as $fieldSet)
	{
		echo $this->form->renderFieldset($fieldSet);
	} ?>

	<div class="control-group akengage-comment-edit-controls">
		<div class="control-label d-none d-md-block">
			&nbsp;
		</div>
		<div class="controls">
			<button type="submit"
					class="btn btn-lg btn-primary">
				<span class="fa fa-comment-dots" aria-hidden="true"></span>
				<?= Text::_('COM_ENGAGE_COMMENTS_FORM_EDIT_BTN_SUBMIT') ?>
			</button>

			<a href="<?= $this->returnUrl ?>"
					id="akengage-comment-edit-cancel"
					class="btn btn-outline-danger">
				<?= Text::_('COM_ENGAGE_COMMENTS_FORM_EDIT_BTN_CANCEL'); ?>
			</a>
		</div>
	</div>
</form>