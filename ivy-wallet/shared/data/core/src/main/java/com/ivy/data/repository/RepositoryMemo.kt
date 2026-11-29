package com.ivy.data.repository

import com.ivy.base.threading.DispatchersProvider
import com.ivy.data.DataObserver
import com.ivy.data.DataWriteEvent
import com.ivy.data.DeleteOperation
import com.ivy.data.model.sync.Identifiable
import com.ivy.data.model.sync.UniqueId
import kotlinx.coroutines.withContext
import javax.inject.Inject

class RepositoryMemoFactory @Inject constructor(
    private val dataObserver: DataObserver,
    private val dispatchers: DispatchersProvider,
) {
    fun <T : Identifiable<TID>, TID : UniqueId> createMemo(
        getDataWriteSaveEvent: (List<T>) -> DataWriteEvent,
        getDateWriteDeleteEvent: (DeleteOperation<TID>) -> DataWriteEvent
    ): RepositoryMemo<T, TID> = RepositoryMemo(
        dataObserver = dataObserver,
        dispatchers = dispatchers,
        getDataWriteSaveEvent = getDataWriteSaveEvent,
        getDataWriteDeleteEvent = getDateWriteDeleteEvent,
    )
}

class RepositoryMemo<T : Identifiable<TID>, TID : UniqueId> internal constructor(
    private val dataObserver: DataObserver,
    private val dispatchers: DispatchersProvider,
    private val getDataWriteSaveEvent: (List<T>) -> DataWriteEvent,
    private val getDataWriteDeleteEvent: (DeleteOperation<TID>) -> DataWriteEvent,
) {

    // Insertion-ordered, so rows that share the same orderNum keep the order the database gave them.
    // (A hash map shuffled them, which made lists visibly re-order a moment after opening.)
    private val _memo = LinkedHashMap<TID, T>()
    val items: Map<TID, T> get() = synchronized(_memo) { LinkedHashMap(_memo) }

    @Volatile
    var findAllMemoized = false
        private set

    init {
        // Sync writes straight to the database, so cached lists must be thrown away when it changes.
        dataObserver.registerInvalidator {
            synchronized(_memo) { _memo.clear() }
            findAllMemoized = false
        }
    }

    suspend fun findAll(
        findAllOperation: suspend () -> List<T>,
        sortMemo: Collection<T>.() -> List<T>,
    ): List<T> {
        return if (findAllMemoized) {
            sortMemo(synchronized(_memo) { _memo.values.toList() })
        } else {
            withContext(dispatchers.io) {
                findAllOperation().also {
                    synchronized(_memo) {
                        _memo.clear() // start from exactly what the database has, in its order
                        it.forEach { item -> _memo[item.id] = item }
                    }
                    findAllMemoized = true
                }
            }
        }
    }

    suspend fun findById(
        id: TID,
        findByIdOperation: suspend (TID) -> T?
    ): T? {
        return synchronized(_memo) { _memo[id] } ?: withContext(dispatchers.io) {
            findByIdOperation(id)?.also(::memoize)
        }
    }

    suspend fun findByIds(
        ids: List<TID>,
        findByIdOperation: suspend (TID) -> T?
    ): List<T> = ids.mapNotNull { id -> findById(id, findByIdOperation) }

    suspend fun save(
        value: T,
        writeOperation: suspend (T) -> Unit,
    ) {
        withContext(dispatchers.io) {
            writeOperation(value)
            memoize(value)
            dataObserver.post(getDataWriteSaveEvent(listOf(value)))
        }
    }

    suspend fun saveMany(
        values: List<T>,
        writeOperation: suspend (List<T>) -> Unit,
    ) {
        withContext(dispatchers.io) {
            writeOperation(values)
            memoize(values)
            dataObserver.post(getDataWriteSaveEvent(values))
        }
    }

    suspend fun deleteById(
        id: TID,
        deleteByIdOperation: suspend (TID) -> Unit,
    ) {
        withContext(dispatchers.io) {
            synchronized(_memo) { _memo.remove(id) }
            deleteByIdOperation(id)
            dataObserver.post(
                getDataWriteDeleteEvent(DeleteOperation.Just(listOf(id)))
            )
        }
    }

    suspend fun deleteAll(
        deleteAllOperation: suspend () -> Unit,
    ) {
        withContext(dispatchers.io) {
            synchronized(_memo) { _memo.clear() }
            deleteAllOperation()
            dataObserver.post(getDataWriteDeleteEvent(DeleteOperation.All))
        }
    }

    private fun memoize(items: List<T>) {
        items.forEach(::memoize)
    }

    private fun memoize(item: T) {
        synchronized(_memo) { _memo[item.id] = item }
    }
}