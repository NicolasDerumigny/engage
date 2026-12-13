<?php
/**
 * @package   AkeebaEngage
 * @copyright Copyright (c)2020-2025 Nicholas K. Dionysopoulos / Akeeba Ltd
 * @license   GNU General Public License version 3, or later
 */

namespace Akeeba\Component\Engage\Administrator\Table;

use Akeeba\Component\Engage\Administrator\Helper\UserFetcher;
use Akeeba\Component\Engage\Administrator\Mixin\TableColumnAliasTrait;
use Akeeba\Component\Engage\Administrator\Mixin\TableCreateModifyTrait;
use Akeeba\Component\Engage\Administrator\Mixin\TriggerEventTrait;
use Akeeba\Component\Engage\Administrator\Model\CommentsModel;
use Exception;
use Joomla\CMS\Component\ComponentHelper;
use Joomla\CMS\Event\AbstractEvent;
use Joomla\CMS\Factory;
use Joomla\CMS\Language\Text;
use Joomla\CMS\MVC\Factory\MVCFactoryServiceInterface;
use Joomla\Database\DatabaseDriver;
use Joomla\Event\DispatcherInterface;
use RuntimeException;
use UnexpectedValueException;
use function is_array;
use function is_null;

defined('_JEXEC') or die;

/**
 * Table class for Akeeba Engage Comment records
 *
 * @property int         $id          Comment ID
 * @property int         $parent_id   Parent comment ID
 * @property int         $asset_id    Asset ID being commented on
 * @property string      $body        Comment body
 * @property string|null $name        Commenter's name. Only used when created_by is 0.
 * @property string|null $email       Commenter's email address. Only used when created_by is 0.
 * @property string|null $ip          IP address of the visitor leaving the comment.
 * @property string      $user_agent  User Agent string of the browser of the visitor leaving the comment.
 * @property int         $enabled     Is the comment published?
 * @property string|null $created     When was the comment created?
 * @property int|null    $created_by  User ID of the user who created the comment, 0 for guest comments.
 * @property string|null $modified    When was the comment modified?
 * @property int|null    $modified_by User ID of the user who modified the comment.
 *
 * @since 3.0.0
 */
#[\AllowDynamicProperties]
class CommentTable extends AbstractTable
{
	use TriggerEventTrait;
	use TableColumnAliasTrait;
	use TableCreateModifyTrait
	{
		TableCreateModifyTrait::onBeforeStore as onBeforeStoreCreateModifyAware;
	}

	/**
	 * Object constructor.
	 *
	 * @param   DatabaseDriver            $db          DatabaseDriver object.
	 * @param   DispatcherInterface|null  $dispatcher  Event dispatcher for this table
	 *
	 * @since   3.0.0
	 */
	public function __construct(DatabaseDriver $db, DispatcherInterface $dispatcher = null)
	{
		parent::__construct('#__engage_comments', 'id', $db, $dispatcher);

		$this->setColumnAlias('published', 'enabled');
		$this->_trackAssets = false;
	}

	/** @inheritdoc */
	public function delete($pk = null)
	{
		$pk = $pk ?? $this->getId();

		$this->triggerEvent('onBeforeDelete', [&$pk]);

		$result = $this->_realDelete($pk);

		$this->triggerEvent('onAfterDelete', [&$result, $pk]);

		return $result;
	}

	/** @inheritdoc */
	public function store($updateNulls = false)
	{
		$isNew = empty($this->id);

		$this->triggerEvent($isNew ? 'onBeforeCreate' : 'onBeforeUpdate', [&$updateNulls]);
		$this->triggerEvent('onBeforeStore', [&$updateNulls]);

		$result = $this->_realStore($updateNulls);

		$this->triggerEvent('onAfterStore', [&$result, $updateNulls]);
		$this->triggerEvent($isNew ? 'onAfterCreate' : 'onAfterUpdate', [&$updateNulls]);

		return $result;
	}

	protected function onAfterCreate($junk)
	{
		/**
		 * This is fugly, but Joomla doesn' help me here. It's supposed to set the ID of the new item in the model
		 * state, and I am supposed to be able to get it in the `postSaveHook`.
		 *
		 * SUPPOSED TO.
		 *
		 * Even though I see Joomla calling setState with the correct value... the value is never set in the model's
		 * state. Therefore, I cannot access it from my controller.
		 *
		 * There are many ways to work around that, none of which is architecturally correct except overriding the
		 * model's save() method, copying and pasting Joomla's code, and introducing a new public variable I can access
		 * from postSaveHook. However, that puts a huge maintenance burden so eff that noise.
		 *
		 * THis leaves us with terrible, architecturally incorrect solutions. Among all bad solutions, using a global
		 * variable is the lightest, and easiest to refactor solution out there.
		 *
		 */
		global $akengage_newcomment_id;

		$akengage_newcomment_id = $this->id;
	}

	/**
	 * Runs after deleting a comment. Used to automatically delete all child comments as well.
	 *
	 * @param   bool  $result  Was the comment deleted?
	 * @param   int   $pk      Primary Key (ID) of the comment deleted
	 *
	 * @throws  Exception
	 * @since   3.0.0
	 */
	protected function onAfterDelete(bool &$result, int $pk): void
	{
		if (!$result)
		{
			return;
		}

		// Get the child comments and delete them as well
		$component = Factory::getApplication()->bootComponent('com_engage');

		if (!$component instanceof MVCFactoryServiceInterface)
		{
			return;
		}

		$factory = $component->getMVCFactory();
		/** @var CommentsModel $commentsModel */
		$commentsModel = $factory->createModel('Comments', 'Administrator', [
			'ignore_request' => true,
		]);

		$commentsModel->setState('filter.parent_id', $pk);
		$commentsModel->setState('list.limit', 30);

		while (true)
		{
			$commentsModel->clearCache();
			$commentsSlice = $commentsModel->getItems();

			if (empty($commentsSlice))
			{
				break;
			}

			$ids = array_map(function ($x) {
				return $x->id;
			}, $commentsSlice);

			$table = clone $this;
			$table->reset();

			foreach ($ids as $id)
			{
				$table->delete($id);
			}
		}
	}

	/**
	 * Runs before checking the table object's data for validity. Performs custom checks.
	 *
	 * @since   3.0.0
	 */
	protected function onBeforeCheck(): void
	{
		// Make sure we have EITHER a user OR both an email and full name
		if (!empty($this->name) && !empty($this->email))
		{
			$this->created_by = 0;
		}

		if (empty($this->created_by) && empty($this->name))
		{
			throw new RuntimeException(Text::_('COM_ENGAGE_COMMENTS_ERR_NO_NAME_OR_EMAIL'));
		}

		// If we have a guest user, make sure we don't have another user with the same email address
		if (($this->created_by <= 0) && !empty($this->email) && !empty(UserFetcher::getUserIdByEmail($this->email)))
		{
			throw new RuntimeException(Text::sprintf('COM_ENGAGE_COMMENTS_ERR_EMAIL_IN_USE', $this->email));
		}

		// Make sure we have a non–empty comment
		$this->body = trim($this->body ?? '');

		if (empty($this->body))
		{
			throw new RuntimeException(Text::_('COM_ENGAGE_COMMENTS_ERR_COMMENT_REQUIRED'));
		}

		// Check the limits
		$cparams       = ComponentHelper::getParams('com_engage');
		$minLength     = $cparams->get('min_length', 0);
		$maxLength     = $cparams->get('max_length', 0);
		// Remove Russian
		if (preg_match('/[\p{Cyrillic}]/u', $this->body)) {
		    throw new RuntimeException(Text::sprintf('Сука Блять'));
		}
		// Correctly count characters
		$body = str_replace("\n", "", str_replace("\r", "", strip_tags($this->body ?? '')));
		$commentLength = function_exists('mb_strlen') ? mb_strlen($body, '8bit') : strlen($body);

		if ($maxLength > 0 && $minLength > 0 && $maxLength < $minLength)
		{
			$maxLength = 0;
		}

		if ($minLength && $commentLength < $minLength)
		{
			throw new RuntimeException(Text::sprintf('COM_ENGAGE_COMMENTS_ERR_COMMENT_MINLENGTH', $minLength));
		}

		if ($maxLength && $commentLength > $maxLength)
		{
			throw new RuntimeException(Text::sprintf('COM_ENGAGE_COMMENTS_ERR_COMMENT_MAXLENGTH', $maxLength));
		}

		// Check whether it is a guest post and has the right to post links
		$isNew   = empty($this->getId());
		$isGuest = empty($this->created_by);

		if ($isNew && $isGuest && $cparams->get('guests_forbid_links', 0) && self::bodyHasLink($this->body))
		{
			throw new RuntimeException(Text::_('COM_ENGAGE_COMMENTS_ERR_COMMENT_LINKS_FORBIDDEN'));
		}

		// Unset the modified data if identical to created data
		if (($this->created == $this->modified) && ($this->created_by == $this->modified_by))
		{
			$this->modified    = null;
			$this->modified_by = null;
		}

		// Any parent ID that's empty or a negative integer gets quashed to zero
		$this->parent_id = (empty($this->parent_id) || (is_numeric($this->parent_id) && ($this->parent_id < 0)))
			? null : (int) $this->parent_id;

		// If it's a reply to another comment let's make sure it exists and for the correct asset ID
		if ($this->parent_id !== null)
		{
			// A non-zero parent ID was provided. Try to load the comment.
			$parent = clone $this;
			$parent->reset();

			if (!$parent->load($this->parent_id))
			{
				throw new RuntimeException(Text::_('COM_ENGAGE_COMMENTS_ERR_INVALID_PARENT'));
			}

			// Make sure the parent belongs to the same asset ID we're trying to comment on.
			if ($parent->asset_id != $this->asset_id)
			{
				throw new RuntimeException(Text::_('COM_ENGAGE_COMMENTS_ERR_INVALID_PARENT_ASSET'));
			}
		}
	}

	/**
	 * Does the comment body contain a link, i.e. an anchor tag with an href attribute?
	 *
	 * HTML comments and CDATA sections are removed before the check so that commented–out markup does not reject an
	 * otherwise valid comment. A bare URL which was not turned into an anchor tag is not a link, therefore it is not
	 * considered by this check.
	 *
	 * @param   string|null  $body  The comment body to inspect
	 *
	 * @return  bool
	 *
	 * @since 3.6.0-fork
	 */
	private static function bodyHasLink(?string $body): bool
	{
		if (empty($body))
		{
			return false;
		}

		$withoutComments = preg_replace('/<!--.*?(-->|$)|<!\[CDATA\[.*?(\]\]>|$)/s', '', $body) ?? $body;

		// An anchor tag with an href attribute is a link, e.g. <a href="…">, <A HREF = '…'>, <a class="x" href=…>
		return (bool) preg_match('/<a\s[^>]*?(?<![-\w])href\s*=/i', $withoutComments);
	}

	/**
	 * Method to delete a row from the database table by primary key value.
	 *
	 * @param   mixed  $pk  An optional primary key value to delete.  If not set the instance property value is used.
	 *
	 * @return  boolean  True on success.
	 *
	 * @throws  UnexpectedValueException
	 * @since   3.0.0
	 */
	private function _realDelete($pk = null)
	{
		if (is_null($pk))
		{
			$pk = [];

			foreach ($this->_tbl_keys as $key)
			{
				$pk[$key] = $this->$key;
			}
		}
		elseif (!is_array($pk))
		{
			$pk = [$this->_tbl_key => $pk];
		}

		foreach ($this->_tbl_keys as $key)
		{
			$pk[$key] = is_null($pk[$key]) ? $this->$key : $pk[$key];

			if ($pk[$key] === null)
			{
				throw new UnexpectedValueException('Null primary key not allowed.');
			}

			$this->$key = $pk[$key];
		}

		// Pre-processing by observers
		$event = AbstractEvent::create(
			'onTableBeforeDelete',
			[
				'subject' => $this,
				'pk'      => $pk,
			]
		);
		$this->getDispatcher()->dispatch('onTableBeforeDelete', $event);

		// Delete the row by primary key.
		$query = $this->_db->getQuery(true)
			->delete($this->_tbl);
		$this->appendPrimaryKeys($query, $pk);

		$this->_db->setQuery($query);

		// Check for a database error.
		$this->_db->execute();

		// Post-processing by observers
		$event = AbstractEvent::create(
			'onTableAfterDelete',
			[
				'subject' => $this,
				'pk'      => $pk,
			]
		);
		$this->getDispatcher()->dispatch('onTableAfterDelete', $event);

		return true;
	}

	/**
	 * Method to store a row in the database from the Table instance properties.
	 *
	 * If a primary key value is set the row with that primary key value will be updated with the instance property
	 * values. If no primary key value is set a new row will be inserted into the database with the properties from the
	 * Table instance.
	 *
	 * @param   boolean  $updateNulls  True to update fields even if they are null.
	 *
	 * @return  boolean  True on success.
	 *
	 * @since   3.0.0
	 */
	private function _realStore($updateNulls = false)
	{
		$result = true;

		$k = $this->_tbl_keys;

		// Pre-processing by observers
		$event = AbstractEvent::create(
			'onTableBeforeStore',
			[
				'subject'     => $this,
				'updateNulls' => $updateNulls,
				'k'           => $k,
			]
		);
		$this->getDispatcher()->dispatch('onTableBeforeStore', $event);

		// We have to unset typeAlias since updateObject / insertObject will try to insert / update all public variables...
		$typeAlias = $this->typeAlias;
		unset($this->typeAlias);

		try
		{
			// If a primary key exists update the object, otherwise insert it.
			if ($this->hasPrimaryKey())
			{
				$this->_db->updateObject($this->_tbl, $this, $this->_tbl_keys, $updateNulls);
			}
			else
			{
				$this->_db->insertObject($this->_tbl, $this, $this->_tbl_keys[0]);
			}
		}
		catch (Exception $e)
		{
			$this->setError($e->getMessage());
			$result = false;
		}

		$this->typeAlias = $typeAlias;

		// Post-processing by observers
		$event = AbstractEvent::create(
			'onTableAfterStore',
			[
				'subject' => $this,
				'result'  => &$result,
			]
		);
		$this->getDispatcher()->dispatch('onTableAfterStore', $event);

		return $result;
	}
}
