<?php
/**
 * @package   AkeebaEngage
 * @copyright Copyright (c)2020-2025 Nicholas K. Dionysopoulos / Akeeba Ltd
 * @license   GNU General Public License version 3, or later
 */

namespace Akeeba\Component\Engage\Site\View\Comment;

defined('_JEXEC') or die;

use Akeeba\Component\Engage\Administrator\Table\CommentTable;
use Akeeba\Component\Engage\Site\Mixin\ModuleRenderAware;
use Akeeba\Component\Engage\Site\Model\CommentModel;
use Joomla\CMS\Factory;
use Joomla\CMS\Form\Form;
use Joomla\CMS\MVC\View\HtmlView as BaseHtmlView;

class HtmlView extends BaseHtmlView
{
	use ModuleRenderAware;

	/**
	 * The attributes of the <html> element which tell the site template which colour scheme to use. The page which
	 * embeds this one in an IFRAME says which ones it uses through the akengage_theme URL parameter, see
	 * getFrameThemeAttributes().
	 *
	 * @var    string[]
	 * @since  3.6.0-fork
	 */
	public $frameThemeAttributes = [
		'data-theme',
		'data-bs-theme',
		'data-color-scheme',
		'data-color-scheme-os',
	];

	/**
	 * Is this the page which the comments load in an IFRAME to edit a comment in place?
	 *
	 * @var    boolean|null  Null when it was not rendered by display() of this class, e.g. by a template override.
	 * @since  3.6.0-fork
	 */
	public $inFrame = null;

	/**
	 * JavaScript to be run in the IFRAME before anything is rendered, to make it use the colour scheme of the page
	 * which embedded it. Empty when this page is not in an IFRAME.
	 *
	 * @var    string
	 * @since  3.6.0-fork
	 */
	public $frameThemeScript = '';

	/**
	 * The colour scheme of the page which embedded this one, ready to be put back in the form as a hidden field so that
	 * a submission which has to be rejected brings the same colours back. Empty when this page is not in an IFRAME, or
	 * when the page which embedded it said nothing which may be copied.
	 *
	 * @var    string
	 * @since  3.6.0-fork
	 */
	public $frameThemeParam = '';

	/**
	 * The comment editing form.
	 *
	 * @var   Form
	 * @since 3.0.0
	 */
	public $form;

	/**
	 * The URL to return to after saving the comment.
	 *
	 * @var   string
	 * @since 3.0.0
	 */
	public $returnUrl;

	/**
	 * The comment we are editing.
	 *
	 * @var   CommentTable
	 * @since 3.0.0
	 */
	public $item;

	/**
	 * The URL option for the component.
	 *
	 * This is used to automatically determine the template overrides path when using _setPath().
	 *
	 * @var    string
	 * @since  3.0.6
	 */
	protected $option = 'com_engage';

	/** @inheritDoc */
	public function display($tpl = null)
	{
		$this->setLayout('edit');
		$this->_setPath('template', [
			JPATH_SITE . '/components/com_engage/tmpl/comment'
		]);
		$this->_setPath('helper', [
			JPATH_SITE . '/components/com_engage/helpers'
		]);

		$this->item = $this->get('Item');

		/*
		 * The comments load this page in an IFRAME inserted in the comment being edited, asking for its chrome-less
		 * version so that the site template does not decorate it with menus, banners and the like. The layout needs to
		 * know, and so does this view: the page in the IFRAME has no way of guessing how the site template chooses its
		 * colours, so the page which embedded it passes them along, to be applied before anything is rendered.
		 */
		$this->inFrame          = (Factory::getApplication()->input->getCmd('tmpl') === 'component');
		$this->frameThemeScript = $this->inFrame ? $this->getFrameThemeScript() : '';

		$frameThemeAttributes   = $this->inFrame ? $this->getFrameThemeAttributes() : [];

		$this->frameThemeParam  = empty($frameThemeAttributes)
			? ''
			: base64_encode(json_encode($frameThemeAttributes));

		/** @var CommentModel $model */
		$model = $this->getModel();

		/*
		 * The comment ID is not passed to getForm(), so the model would otherwise mistake this form for the new
		 * comment form and inject the wrong session data into it. See CommentModel::loadFormData().
		 */
		$model->declareEditingComment((int) ($this->item->id ?? 0));

		$this->form = $this->getForm();

		parent::display($tpl);
	}

	/**
	 * The JavaScript which puts the colour scheme attributes on the <html> element of this page.
	 *
	 * @return  string
	 * @since   3.6.0-fork
	 */
	protected function getFrameThemeScript(): string
	{
		$script = '';

		foreach ($this->getFrameThemeAttributes() as $name => $value)
		{
			$script .= 'document.documentElement.setAttribute(' . json_encode($name) . ', ' . json_encode($value) . ');';
		}

		return $script;
	}

	/**
	 * The colour scheme attributes of the <html> element of the page which embedded this one in an IFRAME. They arrive
	 * in the akengage_theme URL parameter, base64-encoded JSON, since site templates choose their colours in ways which
	 * cannot be guessed. Only the attributes which templates commonly use for that purpose are copied over, and only
	 * when they contain nothing but characters an attribute value may legitimately hold.
	 *
	 * @return  string[]
	 * @since   3.6.0-fork
	 */
	protected function getFrameThemeAttributes(): array
	{
		$encoded = Factory::getApplication()->input->getString('akengage_theme', '');

		if (empty($encoded))
		{
			return [];
		}

		$decoded = json_decode(base64_decode($encoded, true), true);

		if (!\is_array($decoded))
		{
			return [];
		}

		$attributes = [];

		foreach ($decoded as $name => $value)
		{
			if (!\is_string($name) || !\is_string($value))
			{
				continue;
			}

			$name = strtolower(trim($name));

			if (!\in_array($name, $this->frameThemeAttributes, true))
			{
				continue;
			}

			$value = preg_replace('/[^A-Za-z0-9 _:.\/ -]/', '', $value);

			if ($value === '')
			{
				continue;
			}

			$attributes[$name] = $value;
		}

		return $attributes;
	}

}
