
const { pool } = require("../config/db");

const createAppointment = async (req, res) => {
  try {
    const { patientId } = req.params;
    const { appointment_date, reason } = req.body;

    // 1. Validate required input
    if (!appointment_date) {
      return res.status(400).json({
        success: false,
        message: "Appointment date is required",
      });
    }

    // 2. Validate the appointment date
    const appointmentDate = new Date(appointment_date);

    if (Number.isNaN(appointmentDate.getTime())) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid appointment date",
      });
    }

    if (appointmentDate <= new Date()) {
      return res.status(400).json({
        success: false,
        message: "Appointment date must be in the future",
      });
    }

    // 3. Check that the patient exists and has the patient role
    const patientResult = await pool.query(
      `SELECT user_id
       FROM users
       WHERE user_id = $1 AND role = 'patient'`,
      [patientId]
    );

    if (patientResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Patient not found",
      });
    }

    // 4. Confirm that this provider is assigned to the patient
    const assignmentResult = await pool.query(
      `SELECT 1
       FROM provider_patients
       WHERE provider_id = $1 AND patient_id = $2`,
      [req.user.userId, patientId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "You are not assigned to this patient",
      });
    }

    // 5. Save the appointment
   
// 5. Save appointment and create reminder
const client = await pool.connect();

let appointment;

try {
  // Start transaction
  await client.query("BEGIN");

  // Insert appointment
  const appointmentResult = await client.query(
    `INSERT INTO appointments
       (patient_id, provider_id, appointment_date, reason)
     VALUES ($1, $2, $3, $4)
     RETURNING appointment_id, patient_id, provider_id,
               appointment_date, reason, status, created_at`,
    [
      patientId,
      req.user.userId,
      appointmentDate.toISOString(),
      reason || null,
    ]
  );

  appointment = appointmentResult.rows[0];

  // Calculate reminder time (24 hours before appointment)
 const now = new Date();

const hoursUntilAppointment =
  (appointmentDate.getTime() - now.getTime()) /
  (1000 * 60 * 60);

let reminderTime = null;

if (hoursUntilAppointment >= 24) {
  // Reminder 24 hours before
  reminderTime = new Date(
    appointmentDate.getTime() - 24 * 60 * 60 * 1000
  );
} else if (hoursUntilAppointment >= 1) {
  // Reminder 1 hour before
  reminderTime = new Date(
    appointmentDate.getTime() - 1 * 60 * 60 * 1000
  );
} else {
  reminderTime = null;
}
 

  // A reminder is only scheduled when the appointment is at least an hour away.
  // For nearer appointments, reminderTime remains null and no reminder is needed.
 if (reminderTime !== null) {
  await client.query(
    `INSERT INTO reminders
     (patient_id, appointment_id, reminder_time, message)
     VALUES ($1, $2, $3, $4)`,
    [
      patientId,
      appointment.appointment_id,
      reminderTime,
      "Your antenatal care appointment is approaching.",
    ]
  );
}

  // Save both operations
  await client.query("COMMIT");

} catch (error) {
  await client.query("ROLLBACK");
  throw error;

} finally {
  client.release();
}


    return res.status(201).json({
      success: true,
      message: "Appointment scheduled successfully",
      appointment: appointment,
    });
  } catch (error) {
    console.error("Create appointment error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to schedule appointment",
    });
  }

  
};

const getPatientAppointments = async (req, res) => {
  try {
    const { patientId } = req.params;

    // 1. Verify that the patient exists
    const patientResult = await pool.query(
      `SELECT user_id
       FROM users
       WHERE user_id = $1 AND role = 'patient'`,
      [patientId]
    );

    if (patientResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Patient not found",
      });
    }

    // 2. Verify that the provider is assigned to this patient
    const assignmentResult = await pool.query(
      `SELECT 1
       FROM provider_patients
       WHERE provider_id = $1 AND patient_id = $2`,
      [req.user.userId, patientId]
    );

    if (assignmentResult.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: "You are not assigned to this patient",
      });
    }

    // 3. Retrieve appointments for this provider and patient
    const result = await pool.query(
      `SELECT appointment_id, patient_id, provider_id,
              appointment_date, reason, status, created_at
       FROM appointments
       WHERE patient_id = $1 AND provider_id = $2
       ORDER BY appointment_date ASC`,
      [patientId, req.user.userId]
    );

    return res.status(200).json({
      success: true,
      count: result.rows.length,
      appointments: result.rows,
    });
  } catch (error) {
    console.error("Get patient appointments error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve appointments",
    });
  }
};


const updateAppointment = async (req, res) => {
  const client = await pool.connect();

  let transactionStarted = false;

  try {
    const { patientId, appointmentId } = req.params;
    const { appointment_date, status } = req.body;

    // 1. Validate that at least one field is provided
    if (
      appointment_date === undefined &&
      status === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide appointment date or status to update",
      });
    }

    // 2. Validate appointment date if provided
    let appointmentDate;

    if (appointment_date !== undefined) {
      if (!appointment_date) {
        return res.status(400).json({
          success: false,
          message: "Appointment date cannot be empty",
        });
      }

      appointmentDate = new Date(appointment_date);

      if (Number.isNaN(appointmentDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid appointment date",
        });
      }

      if (appointmentDate <= new Date()) {
        return res.status(400).json({
          success: false,
          message: "Appointment date must be in the future",
        });
      }
    }

    // 3. Validate status
    const allowedStatuses = [
      "scheduled",
      "completed",
      "cancelled",
    ];

    if (
      status !== undefined &&
      !allowedStatuses.includes(status)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid appointment status",
      });
    }

    // 4. Start transaction
    await client.query("BEGIN");
    transactionStarted = true;

    // 5. Verify provider assignment
    const assignmentResult = await client.query(
      `SELECT 1
       FROM provider_patients
       WHERE provider_id = $1 AND patient_id = $2`,
      [req.user.userId, patientId]
    );

    if (assignmentResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(403).json({
        success: false,
        message: "You are not assigned to this patient",
      });
    }

    // 6. Find and lock the appointment
    const appointmentResult = await client.query(
      `SELECT appointment_id, status
       FROM appointments
       WHERE appointment_id = $1
         AND patient_id = $2
         AND provider_id = $3
       FOR UPDATE`,
      [appointmentId, patientId, req.user.userId]
    );

    if (appointmentResult.rows.length === 0) {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(404).json({
        success: false,
        message: "Appointment not found",
      });
    }

    const currentAppointment = appointmentResult.rows[0];

    // 7. Prevent changes to completed or cancelled appointments
    if (currentAppointment.status !== "scheduled") {
      await client.query("ROLLBACK");
      transactionStarted = false;

      return res.status(400).json({
        success: false,
        message: "Completed or cancelled appointments cannot be updated",
      });
    }

    // 8. Build appointment update query
    const updates = [];
    const values = [];

    if (appointment_date !== undefined) {
      values.push(appointmentDate.toISOString());
      updates.push(`appointment_date = $${values.length}`);
    }

    if (status !== undefined) {
      values.push(status);
      updates.push(`status = $${values.length}`);
    }

    values.push(appointmentId, patientId, req.user.userId);

    const result = await client.query(
      `UPDATE appointments
       SET ${updates.join(", ")}
       WHERE appointment_id = $${values.length - 2}
         AND patient_id = $${values.length - 1}
         AND provider_id = $${values.length}
       RETURNING appointment_id, patient_id, provider_id,
                 appointment_date, reason, status, created_at`,
      values
    );

    const updatedAppointment = result.rows[0];

    // 9. Synchronize reminders
    if (
      updatedAppointment.status === "completed" ||
      updatedAppointment.status === "cancelled"
    ) {
      // Cancel pending reminders
      if (reminderTime !== null) {
  await client.query(
    `INSERT INTO reminders
     (patient_id, appointment_id, reminder_time, message)
     VALUES ($1, $2, $3, $4)`,
    [
      patientId,
      appointment.appointment_id,
      reminderTime,
      "Your antenatal care appointment is approaching.",
    ]
  );
}

    } else if (appointment_date !== undefined) {
      // Calculate reminder time: 24 hours before appointment
      const now = new Date();

const hoursUntilAppointment =
  (appointmentDate.getTime() - now.getTime()) /
  (1000 * 60 * 60);

let reminderTime = null;

if (hoursUntilAppointment >= 24) {
  reminderTime = new Date(
    appointmentDate.getTime() - 24 * 60 * 60 * 1000
  );
} else if (hoursUntilAppointment >= 1) {
  reminderTime = new Date(
    appointmentDate.getTime() - 60 * 60 * 1000
  );
}

      // Update reminder time and make it pending again
      await client.query(
        `UPDATE reminders
         SET reminder_time = $1,
             status = 'pending'
         WHERE appointment_id = $2`,
        [
          reminderTime.toISOString(),
          appointmentId,
        ]
      );
    }

    // 10. Save appointment and reminder changes
    await client.query("COMMIT");
    transactionStarted = false;

    return res.status(200).json({
      success: true,
      message: "Appointment updated successfully",
      appointment: updatedAppointment,
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query("ROLLBACK");
    }

    console.error("Update appointment error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update appointment",
    });

  } finally {
    client.release();
  }
};


const getMyAppointments = async (req, res) => {
  try {
    // Get the patient ID from the authenticated token
    const patientId = req.user.userId;

    // Retrieve only this patient's appointments
    const result = await pool.query(
      `SELECT
         appointment_id,
         appointment_date,
         reason,
         status,
         created_at
       FROM appointments
       WHERE patient_id = $1
       ORDER BY appointment_date DESC`,
      [patientId]
    );

    return res.status(200).json({
      success: true,
      count: result.rows.length,
      appointments: result.rows,
    });
  } catch (error) {
    console.error("Get my appointments error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to retrieve your appointments",
    });
  }
};

module.exports = {
  createAppointment,
  getPatientAppointments,
   updateAppointment,
   getMyAppointments,
};
